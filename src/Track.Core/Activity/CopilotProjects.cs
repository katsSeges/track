using System.Diagnostics;
using System.IO.Abstractions;
using Microsoft.Data.Sqlite;

namespace Track.Core.Activity;

internal sealed record CopilotSessionLink(string SessionId, string ParentSessionId, string? Name, string? ParentName);

/// <summary>Reads explicit desktop coordination links, not repository membership or transcript contents.</summary>
internal sealed class CopilotProjects
{
    private readonly Dictionary<string, DateTimeOffset> _starts = new(StringComparer.Ordinal);

    public static IReadOnlyList<CopilotSessionLink> Read(IFileSystem fileSystem, string path)
    {
        if (!fileSystem.File.Exists(path))
        {
            return [];
        }

        try
        {
            using var db = new SqliteConnection(new SqliteConnectionStringBuilder
            {
                DataSource = path,
                Mode = SqliteOpenMode.ReadOnly,
                Pooling = false,
                DefaultTimeout = 1,
            }.ToString());
            db.Open();
            using var command = db.CreateCommand();
            command.CommandText = """
                WITH identities(alias, session_id, name) AS (
                    SELECT id, session_id, name FROM workspaces WHERE archived_at IS NULL AND session_id IS NOT NULL
                    UNION
                    SELECT session_id, session_id, name FROM workspaces WHERE archived_at IS NULL AND session_id IS NOT NULL
                    UNION
                    SELECT a.session_id, w.session_id, w.name FROM workspace_session_aliases a
                        JOIN workspaces w ON w.id = a.workspace_id WHERE w.archived_at IS NULL AND w.session_id IS NOT NULL
                    UNION
                    SELECT id, id, title FROM sessions WHERE archived_at IS NULL
                ), links(session_id, parent, name) AS (
                    SELECT session_id, coordinating_creator_session_id, name FROM workspaces
                        WHERE archived_at IS NULL AND coordinating_creator_session_id IS NOT NULL
                    UNION ALL
                    SELECT c.session_id, c.coordinating_creator_session_id, s.title FROM chat_parent_links c
                        JOIN sessions s ON s.id = c.session_id
                        WHERE s.archived_at IS NULL AND c.coordinating_creator_session_id IS NOT NULL
                )
                SELECT child.alias, COALESCE(parent.session_id, l.parent), l.name, parent.name
                FROM links l JOIN identities child ON child.session_id = l.session_id
                LEFT JOIN identities parent ON parent.alias = l.parent
                """;
            using var rows = command.ExecuteReader();
            var links = new List<CopilotSessionLink>();
            while (rows.Read())
            {
                links.Add(new(rows.GetString(0), rows.GetString(1),
                    rows.IsDBNull(2) ? null : rows.GetString(2), rows.IsDBNull(3) ? null : rows.GetString(3)));
            }

            return links;
        }
        catch (Exception e) when (e is SqliteException or IOException or UnauthorizedAccessException)
        {
            // CLI-only installs need no database. An unavailable/new desktop schema must not hide independent work.
            Trace.TraceWarning("Copilot Project metadata could not be read ({0}); showing sessions separately.", e.GetType().Name);
            return [];
        }
    }

    public IReadOnlyList<AgentActivity> Group(IReadOnlyList<AgentActivity> working, IReadOnlyList<CopilotSessionLink> metadata)
    {
        var links = metadata.GroupBy(l => l.SessionId).ToDictionary(g => g.Key, g => g.First(), StringComparer.Ordinal);
        var agents = working.Where(a => a.Tool == Tool.Copilot).ToDictionary(a => a.SessionId, StringComparer.Ordinal);
        var groups = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal);
        foreach (var agent in agents.Values)
        {
            var path = new HashSet<string>(StringComparer.Ordinal) { agent.SessionId };
            var root = agent.SessionId;
            while (links.TryGetValue(root, out var link))
            {
                if (!path.Add(link.ParentSessionId))
                {
                    // Broken/cyclic metadata is not evidence that these independent sessions belong together.
                    root = agent.SessionId;
                    path = [agent.SessionId];
                    break;
                }

                root = link.ParentSessionId;
            }

            if (!groups.TryGetValue(root, out var members))
            {
                groups[root] = members = new HashSet<string>(StringComparer.Ordinal);
            }

            members.UnionWith(path);
        }

        var result = working.Where(a => a.Tool != Tool.Copilot).ToList();
        foreach (var (root, members) in groups)
        {
            if (members.Count == 1 && (!_starts.ContainsKey(root) || !links.Values.Any(l => l.ParentSessionId == root)))
            {
                result.Add(agents[root]);
                continue;
            }

            var active = members.Where(agents.ContainsKey).Select(id => agents[id]).ToList();
            // Wall-clock span of current work, never the sum of overlapping workers or the Project's lifetime.
            var start = active.Min(a => a.TurnStartedUtc);
            start = _starts.TryGetValue(root, out var previous) && previous < start ? previous : start;
            _starts[root] = start;
            var parent = agents.GetValueOrDefault(root) ?? new AgentActivity(Tool.Copilot, root, start, start, null);
            var subs = new List<SubAgentActivity>();
            void Add(string id, int depth)
            {
                if (agents.TryGetValue(id, out var own))
                {
                    if (depth > 0)
                    {
                        subs.Add(new(Tool.Copilot, id, links[id].Name ?? "Copilot session", null, own.Model,
                            depth, own.TurnStartedUtc, own.TurnEndedUtc, 0, OwnSession: true));
                    }

                    subs.AddRange(own.Subs.Select(s => s with { Depth = s.Depth + depth }));
                }
                else if (depth > 0)
                {
                    subs.Add(new(Tool.Copilot, id, links[id].Name ?? "Copilot session", null, null,
                        depth, start, start, 0, OwnSession: true, Idle: true));
                }

                foreach (var child in members.Where(child => child != root && links[child].ParentSessionId == id)
                             .OrderBy(child => agents.TryGetValue(child, out var a) ? a.TurnStartedUtc : start).ThenBy(child => child, StringComparer.Ordinal))
                {
                    Add(child, depth + 1);
                }
            }

            Add(root, 0);
            result.Add(parent with
            {
                TurnStartedUtc = start,
                TurnEndedUtc = null,
                SubAgents = subs,
                Name = links.Values.First(l => l.ParentSessionId == root).ParentName ?? "Copilot Project",
                IsProjectGroup = true,
            });
        }

        var current = result.Where(a => a.IsProjectGroup).Select(a => a.SessionId).ToHashSet(StringComparer.Ordinal);
        _starts.Keys.Where(id => !current.Contains(id)).ToList().ForEach(id => _starts.Remove(id));

        return result.OrderBy(a => a.TurnStartedUtc).ThenBy(a => a.Tool).ToList();
    }
}
