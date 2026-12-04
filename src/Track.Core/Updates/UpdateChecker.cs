using System.Text.Json;

namespace Track.Core.Updates;

public sealed record AvailableUpdate(string Version, string ReleaseUrl)
{
    public string Message(bool npmInstall) => npmInstall
        ? $"Quit Track, then run npm i -g track-tray@latest and track-tray. {ReleaseUrl}"
        : $"Download and run the new installer: {ReleaseUrl}";
}

/// <summary>Checks only metadata. Network and malformed-response errors are reported by the shell.</summary>
public sealed class UpdateChecker(HttpClient http)
{
    public async Task<AvailableUpdate?> CheckAsync(Version current, string lastNotified, CancellationToken cancellationToken = default)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "https://api.github.com/repos/katsSeges/track/releases/latest");
        request.Headers.UserAgent.ParseAdd($"Track/{current}");
        request.Headers.Accept.ParseAdd("application/vnd.github+json");
        using var response = await http.SendAsync(request, cancellationToken);
        response.EnsureSuccessStatusCode();
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
        var tag = json.RootElement.GetProperty("tag_name").GetString();
        if (tag is null || !tag.StartsWith('v') || !Version.TryParse(tag[1..], out var latest)
            || latest.Build < 0 || latest.Revision >= 0)
        {
            throw new FormatException("GitHub returned an invalid stable release tag.");
        }

        if (latest <= current || tag == lastNotified)
        {
            return null;
        }

        return new AvailableUpdate(tag, $"https://github.com/katsSeges/track/releases/tag/{tag}");
    }
}
