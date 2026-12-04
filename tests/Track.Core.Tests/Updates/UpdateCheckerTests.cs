using System.Net;
using System.Text.Json;
using Track.Core.Updates;

namespace Track.Core.Tests.Updates;

public class UpdateCheckerTests
{
    [Theory]
    [InlineData("v1.4.2", "", true)]
    [InlineData("v2.0.0", "v1.4.2", true)]
    [InlineData("v1.4.1", "", false)]
    [InlineData("v1.3.9", "", false)]
    [InlineData("v1.4.2", "v1.4.2", false)]
    public async Task Only_a_newer_not_yet_notified_version_is_reported(string tag, string notified, bool available)
    {
        using var http = new HttpClient(new Handler(request =>
        {
            Assert.Equal("https://api.github.com/repos/katsSeges/track/releases/latest", request.RequestUri!.ToString());
            Assert.Equal("Track/1.4.1", request.Headers.UserAgent.ToString());
            Assert.Equal("application/vnd.github+json", request.Headers.Accept.ToString());
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent($$"""{"tag_name":"{{tag}}"}""") };
        }));
        var update = await new UpdateChecker(http).CheckAsync(new Version(1, 4, 1), notified);
        if (available)
        {
            Assert.NotNull(update);
            Assert.Equal(tag, update.Version);
            Assert.Equal($"https://github.com/katsSeges/track/releases/tag/{tag}", update.ReleaseUrl);
            Assert.Equal($"Quit Track, then run npm i -g track-tray@latest and track-tray. {update.ReleaseUrl}", update.Message(true));
            Assert.Equal($"Download and run the new installer: {update.ReleaseUrl}", update.Message(false));
        }
        else
        {
            Assert.Null(update);
        }
    }

    [Theory]
    [InlineData("null")]
    [InlineData("\"1.5.0\"")]
    [InlineData("\"vbad\"")]
    [InlineData("\"v1.5\"")]
    [InlineData("\"v1.5.0.1\"")]
    [InlineData("\"v1.5.0-beta.1\"")]
    public async Task Invalid_tags_are_errors_not_updates(string tag)
    {
        using var http = Json($$"""{"tag_name":{{tag}}}""");
        await Assert.ThrowsAsync<FormatException>(() => new UpdateChecker(http).CheckAsync(new Version(1, 4, 1), ""));
    }

    [Fact]
    public async Task Http_and_json_errors_propagate_to_the_shell_for_logging()
    {
        using var denied = new HttpClient(new Handler(_ => new HttpResponseMessage(HttpStatusCode.Forbidden)));
        await Assert.ThrowsAsync<HttpRequestException>(() => new UpdateChecker(denied).CheckAsync(new Version(1, 4, 1), ""));
        using var broken = Json("not JSON");
        await Assert.ThrowsAnyAsync<JsonException>(() => new UpdateChecker(broken).CheckAsync(new Version(1, 4, 1), ""));
        using var missing = Json("{}");
        await Assert.ThrowsAsync<KeyNotFoundException>(() => new UpdateChecker(missing).CheckAsync(new Version(1, 4, 1), ""));
        using var wrongType = Json("""{"tag_name":42}""");
        await Assert.ThrowsAsync<InvalidOperationException>(() => new UpdateChecker(wrongType).CheckAsync(new Version(1, 4, 1), ""));
    }

    [Fact]
    public async Task Cancellation_propagates_without_reporting_an_update()
    {
        using var http = Json("""{"tag_name":"v2.0.0"}""");
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            new UpdateChecker(http).CheckAsync(new Version(1, 4, 1), "", cancellation.Token));
    }

    private static HttpClient Json(string text) => new(new Handler(_ =>
        new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(text) }));

    private sealed class Handler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            return Task.FromResult(respond(request));
        }
    }
}
