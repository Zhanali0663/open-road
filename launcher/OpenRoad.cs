// OpenRoad.exe: the whole built game inside one program. Unpacks it once, serves it to this computer
// only and opens it in its own Edge or Chrome window; closing the window ends the program.
// Build: powershell -ExecutionPolicy Bypass -File launcher/build.ps1
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

static class OpenRoad
{
    // fixed: the saved progress belongs to this address
    const int Port = 47663;
    static readonly string Url = "http://localhost:" + Port + "/";
    static readonly string Home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenRoad");

    static readonly Dictionary<string, string> Types = new Dictionary<string, string> {
        { ".html", "text/html; charset=utf-8" }, { ".js", "text/javascript" }, { ".css", "text/css" },
        { ".json", "application/json" }, { ".wasm", "application/wasm" }, { ".png", "image/png" },
        { ".jpg", "image/jpeg" }, { ".webp", "image/webp" }, { ".mp3", "audio/mpeg" },
        { ".glb", "model/gltf-binary" }, { ".gltf", "model/gltf+json" },
    };

    [STAThread]
    static void Main()
    {
        try
        {
            bool first;
            using (new Mutex(true, "OpenRoad-launcher", out first))
            {
                if (!first) { Open(); return; }
                string root = Unpack();
                var server = new HttpListener();
                server.Prefixes.Add(Url);
                server.Start();
                var thread = new Thread(() => Serve(server, root)) { IsBackground = true };
                thread.Start();

                Process window = Open();
                if (window != null) window.WaitForExit();
                else MessageBox.Show("Игра открыта в браузере: " + Url + "\nНажмите OK, когда закончите играть.", "Open Road");
            }
        }
        catch (Exception e) { MessageBox.Show("Не получилось запустить игру:\n" + e.Message, "Open Road"); }
    }

    // a new build of the program unpacks into a new folder and drops the older ones
    static string Unpack()
    {
        var self = Assembly.GetExecutingAssembly();
        string root = Path.Combine(Home, "game-" + self.ManifestModule.ModuleVersionId.ToString("N"));
        if (Directory.Exists(root)) return root;
        Directory.CreateDirectory(Home);
        foreach (string old in Directory.GetDirectories(Home, "game-*")) Directory.Delete(old, true);
        string part = root + ".part"; // renamed at the end, so a half unpacked game is never used
        using (var zip = new ZipArchive(self.GetManifestResourceStream("game.zip"), ZipArchiveMode.Read))
            zip.ExtractToDirectory(part);
        Directory.Move(part, root);
        return root;
    }

    static void Serve(HttpListener server, string root)
    {
        while (true)
        {
            HttpListenerContext context = server.GetContext();
            ThreadPool.QueueUserWorkItem(_ => Answer(context, root));
        }
    }

    static void Answer(HttpListenerContext context, string root)
    {
        var response = context.Response;
        try
        {
            string path = Uri.UnescapeDataString(context.Request.Url.AbsolutePath);
            if (path.EndsWith("/")) path += "index.html";
            string file = Path.GetFullPath(Path.Combine(root, path.TrimStart('/')));
            if (!file.StartsWith(root + Path.DirectorySeparatorChar) || !File.Exists(file)) response.StatusCode = 404;
            else
            {
                string type;
                response.ContentType = Types.TryGetValue(Path.GetExtension(file), out type) ? type : "application/octet-stream";
                using (var stream = File.OpenRead(file))
                {
                    response.ContentLength64 = stream.Length;
                    stream.CopyTo(response.OutputStream);
                }
            }
            response.Close();
        }
        catch { response.Abort(); } // the game window was closed or reloaded mid-download
    }

    // its own browser profile, so that the process lives exactly as long as the game window
    static Process Open()
    {
        foreach (var folder in new[] { Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                                       Environment.GetEnvironmentVariable("ProgramW6432"),
                                       Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData) })
            foreach (var exe in new[] { @"Microsoft\Edge\Application\msedge.exe", @"Google\Chrome\Application\chrome.exe" })
            {
                if (string.IsNullOrEmpty(folder)) continue;
                string browser = Path.Combine(folder, exe);
                if (!File.Exists(browser)) continue;
                return Process.Start(browser, "--app=" + Url + " --start-maximized --no-first-run --disable-background-mode" +
                    " --autoplay-policy=no-user-gesture-required --user-data-dir=\"" + Path.Combine(Home, "browser") + "\"");
            }
        Process.Start(Url);
        return null;
    }
}
