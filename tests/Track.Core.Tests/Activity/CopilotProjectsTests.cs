using System.IO.Abstractions;
using Microsoft.Data.Sqlite;
using Track.Core.Activity;
using Track.Core.Ingest;

namespace Track.Core.Tests.Activity;

public sealed class CopilotProjectsTests : IDisposable
{
    private readonly string _home = Path.Combine(Path.GetTempPath(), "track-projects-" + Guid.NewGuid().ToString("N"));
    private static readonly DateTimeOffset Now = new(2026, 12, 4, 10, 0, 0, TimeSpan.Zero);

    [Fact]
    public void Coordinated_workspaces_and_chats_group_without_merging_independent_sessions()
    {
        Directory.CreateDirectory(Path.Combine(_home, ".copilot"));
        using (var db = new SqliteConnection($"Data Source={Path.Combine(_home, ".copilot", "data.db")}"))
        {
            db.Open();
            using var command = db.CreateCommand();
            command.CommandText = """
                CREATE TABLE workspaces (id TEXT, session_id TEXT, name TEXT, creator_session_id TEXT,
                    coordinating_creator_session_id TEXT, archived_at TEXT);
                CREATE TABLE workspace_session_aliases (session_id TEXT, workspace_id TEXT);
                CREATE TABLE sessions (id TEXT, title TEXT, archived_at TEXT);
                CREATE TABLE chat_parent_links (session_id TEXT, parent_session_id TEXT, coordinating_creator_session_id TEXT);
                INSERT INTO sessions VALUES ('project', 'Demo project', NULL), ('chat', NULL, NULL), ('orphan', NULL, NULL);
                INSERT INTO workspaces VALUES ('workspace', 'child', 'Implementation', 'project', 'project', NULL),
                    ('detached-workspace', 'independent', 'Independent', 'project', NULL, NULL);
                INSERT INTO chat_parent_links VALUES ('chat', 'project', 'project'), ('orphan', 'missing', 'missing');
                INSERT INTO workspace_session_aliases VALUES ('previous-child', 'workspace');
                INSERT INTO workspaces VALUES ('parent-workspace', 'parent-log', 'Parent', NULL, NULL, NULL),
                    ('alias-workspace', 'alias-child', 'Nested', 'parent-workspace', 'parent-workspace', NULL),
                    ('archived-workspace', 'archived-child', 'Archived', 'project', 'project', '2026-12-03');
                INSERT INTO workspace_session_aliases VALUES ('old-alias-child', 'alias-workspace');
                """;
            command.ExecuteNonQuery();
        }

        Log("project", """
            {"type":"session.start","timestamp":"2026-12-01T10:00:00Z"}
            {"type":"user.message","timestamp":"2026-12-04T09:50:00Z"}
            {"type":"session.task_complete","timestamp":"2026-12-04T09:51:00Z"}
            """, Now.AddMinutes(-9));
        Log("child", """
            {"type":"user.message","timestamp":"2026-12-04T09:52:00Z"}
            {"type":"assistant.turn_start","timestamp":"2026-12-04T09:59:50Z"}
            """, Now);
        Log("chat", """
            {"type":"user.message","timestamp":"2026-12-04T09:55:00Z"}
            {"type":"assistant.turn_start","timestamp":"2026-12-04T09:59:50Z"}
            """, Now);
        Log("independent", """
            {"type":"user.message","timestamp":"2026-12-04T09:59:00Z"}
            """, Now);

        var reader = new ActivityReader(new FileSystem(), new LogScanner(new FileSystem(), LogSources.Default(_home)), new AgentActivityTracker());
        var agents = reader.Tracker.Working(Now, reader.Refresh(Now), _ => true);

        Assert.Equal(2, agents.Count);
        var project = Assert.Single(agents, a => a.SessionId == "project");
        Assert.Equal(["child", "chat"], project.Subs.Select(s => s.Id));
        Assert.All(project.Subs, s => Assert.True(s.OwnSession));
        Assert.Equal(Now.AddMinutes(-8), project.TurnStartedUtc);
        Assert.Null(project.TurnEndedUtc); // delegated work keeps the task wall clock running
        Assert.Contains(agents, a => a.SessionId == "independent");

        var metadata = CopilotProjects.Read(new FileSystem(), Path.Combine(_home, ".copilot", "data.db"));
        Assert.Contains(metadata, l => l.SessionId == "previous-child" && l.ParentSessionId == "project");
        Assert.Contains(metadata, l => l.SessionId == "old-alias-child" && l.ParentSessionId == "parent-log" && l.ParentName == "Parent");
        Assert.DoesNotContain(metadata, l => l.SessionId == "archived-child");

        // Detaching in the app takes effect even when no log has changed.
        using (var db = new SqliteConnection($"Data Source={Path.Combine(_home, ".copilot", "data.db")}"))
        {
            db.Open();
            using var command = db.CreateCommand();
            command.CommandText = "UPDATE workspaces SET coordinating_creator_session_id = NULL; UPDATE chat_parent_links SET coordinating_creator_session_id = NULL;";
            command.ExecuteNonQuery();
        }

        var detached = reader.Tracker.Working(Now, reader.Refresh(Now), _ => true);
        Assert.Equal(3, detached.Count);
        Assert.All(detached, a => Assert.False(a.IsProjectGroup));
    }

    [Fact]
    public void Nested_sessions_keep_runtime_agents_at_the_right_depth_and_do_not_add_parallel_times()
    {
        var projects = new CopilotProjects();
        var root = new AgentActivity(Tool.Copilot, "root", Now.AddMinutes(-8), Now.AddDays(-3), "m",
            TurnEndedUtc: Now.AddMinutes(-8)); // its own timer would be 0:00 while delegated work runs
        var child = new AgentActivity(Tool.Copilot, "child", Now.AddMinutes(-6), Now.AddMinutes(-6), "m", SubAgents:
            [new SubAgentActivity(Tool.Copilot, "runtime", "Implementer", null, "m", 1, Now.AddMinutes(-4), null, 20)]);
        CopilotSessionLink[] links =
        [
            new("middle", "root", "Coordinator", "Demo project"),
            new("child", "middle", "Implementation", "Coordinator"),
        ];

        var group = Assert.Single(projects.Group([root, child], links));
        Assert.Equal("Demo project", group.Name);
        Assert.Equal(root.TurnStartedUtc, group.TurnStartedUtc);
        Assert.Null(group.TurnEndedUtc);
        Assert.Equal([("middle", 1), ("child", 2), ("runtime", 3)], group.Subs.Select(s => (s.Id, s.Depth)));
        Assert.True(group.Subs[0].Idle);
        Assert.False(group.Subs[0].Running);
        Assert.True(group.Subs[1].OwnSession);
        Assert.False(group.Subs[2].OwnSession);

        // The earliest worker finishing must not make the group timer jump forward.
        Assert.Equal(root.TurnStartedUtc, Assert.Single(projects.Group([child], links)).TurnStartedUtc);
        Assert.Equal(root.TurnStartedUtc, Assert.Single(projects.Group([root, child], links)).TurnStartedUtc);
        Assert.True(Assert.Single(projects.Group([root], links)).IsProjectGroup);
        Assert.Empty(projects.Group([], links));
        Assert.Equal(child.TurnStartedUtc, Assert.Single(projects.Group([child], links)).TurnStartedUtc);
        Assert.False(Assert.Single(projects.Group([root], [])).IsProjectGroup);
    }

    [Fact]
    public void Cyclic_metadata_preserves_each_session_instead_of_hiding_work_or_recursing_forever()
    {
        var a = new AgentActivity(Tool.Copilot, "a", Now, Now, null);
        var b = a with { SessionId = "b" };
        var c = a with { SessionId = "c" };
        CopilotSessionLink[] links = [new("a", "b", null, null), new("b", "a", null, null), new("c", "a", null, null)];

        var result = new CopilotProjects().Group([a, b, c], links);

        Assert.Equal(["a", "b", "c"], result.Select(s => s.SessionId));
        Assert.All(result, s => Assert.False(s.IsProjectGroup));
    }

    [Fact]
    public void Missing_names_have_clear_labels_and_other_providers_are_never_grouped()
    {
        var child = new AgentActivity(Tool.Copilot, "child", Now, Now, null);
        var claude = child with { Tool = Tool.Claude };
        var result = new CopilotProjects().Group([child, claude],
            [new("child", "middle", null, null), new("middle", "root", null, null)]);

        Assert.Contains(claude, result);
        var group = Assert.Single(result, a => a.Tool == Tool.Copilot);
        Assert.Equal("Copilot Project", group.Name);
        Assert.All(group.Subs, s => Assert.Equal("Copilot session", s.Name));
    }

    [Fact]
    public void An_unavailable_or_unsupported_database_is_read_only_and_leaves_sessions_ungrouped()
    {
        Directory.CreateDirectory(_home);
        var path = Path.Combine(_home, "data.db");
        File.WriteAllText(path, "not a sqlite database");
        var original = File.ReadAllBytes(path);

        Assert.Empty(CopilotProjects.Read(new FileSystem(), path));
        Assert.Equal(original, File.ReadAllBytes(path));
        Assert.Empty(CopilotProjects.Read(new FileSystem(), Path.Combine(_home, "missing.db")));
        Assert.False(File.Exists(Path.Combine(_home, "missing.db")));
    }

    [Fact]
    public void A_waiting_child_marks_its_project_as_needing_input_and_resuming_clears_it()
    {
        var tracker = new AgentActivityTracker
        {
            CopilotLinks = [new("child", "project", null, null), new("project", "child", null, null)],
        };
        tracker.Apply(new(Tool.Copilot, "child", ActivityKind.TurnStart, Now.AddMinutes(-1)));
        tracker.Apply(new(Tool.Copilot, "child", ActivityKind.WaitStart, Now));

        Assert.Contains((Tool.Copilot, "project"), tracker.Waiting());
        Assert.Contains((Tool.Copilot, "child"), tracker.Waiting());
        tracker.Apply(new(Tool.Copilot, "child", ActivityKind.WaitEnd, Now.AddMinutes(1)));
        Assert.Empty(tracker.Waiting());
    }

    private void Log(string session, string lines, DateTimeOffset written)
    {
        var folder = Path.Combine(_home, ".copilot", "session-state", session);
        Directory.CreateDirectory(folder);
        var path = Path.Combine(folder, "events.jsonl");
        File.WriteAllText(path, lines + "\n");
        File.SetLastWriteTimeUtc(path, written.UtcDateTime);
    }

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        if (Directory.Exists(_home))
        {
            Directory.Delete(_home, recursive: true);
        }
    }
}
