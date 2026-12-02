// TvosWatchdog: Windows service (session 0) that keeps the user-session supervisor
// alive. A service can't inject input or own windows in the user's desktop, so it
// never starts the agent itself: when the supervisor's heartbeat goes stale it
// re-runs the logon scheduled task, which starts the supervisor in the user session.

using System;
using System.Diagnostics;
using System.IO;
using System.ServiceProcess;
using System.Threading;

namespace Tvos
{
    public class TvosWatchdog : ServiceBase
    {
        private Timer timer;
        private readonly string dataDir;
        private readonly string heartbeatFile;
        private readonly string logFile;
        private DateTime lastKick = DateTime.MinValue;

        public TvosWatchdog()
        {
            ServiceName = "TvosWatchdog";
            CanStop = true;
            dataDir = Environment.GetEnvironmentVariable("TVOS_DATA_DIR") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "TVOS");
            heartbeatFile = Path.Combine(dataDir, "supervisor.heartbeat");
            logFile = Path.Combine(dataDir, "logs", "watchdog-service.log");
        }

        private void Log(string msg)
        {
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(logFile));
                File.AppendAllText(logFile, DateTime.Now.ToString("s") + " " + msg + Environment.NewLine);
            }
            catch { }
        }

        protected override void OnStart(string[] args)
        {
            Log("service started");
            timer = new Timer(_ => Check(), null, TimeSpan.FromSeconds(60), TimeSpan.FromSeconds(30));
        }

        protected override void OnStop()
        {
            if (timer != null) timer.Dispose();
            Log("service stopped");
        }

        private static bool UserLoggedOn()
        {
            // explorer.exe (or the shell replacement) only runs in an interactive session.
            return Process.GetProcessesByName("explorer").Length > 0 || Process.GetProcessesByName("electron").Length > 0;
        }

        private void Check()
        {
            try
            {
                if (!UserLoggedOn()) return;
                // An update that was cut off (power cut, crash) comes before everything else.
                if (RescueStuckUpdate()) return;
                // Stopped on purpose with "Stop TV": stay out until "Start TV" or the next sign-in.
                if (File.Exists(Path.Combine(dataDir, "stopped"))) return;
                DateTime last = File.Exists(heartbeatFile) ? File.GetLastWriteTimeUtc(heartbeatFile) : DateTime.MinValue;
                double age = (DateTime.UtcNow - last).TotalSeconds;
                if (age < 90) return;
                if ((DateTime.UtcNow - lastKick).TotalMinutes < 3) return;
                lastKick = DateTime.UtcNow;
                Log("supervisor heartbeat is " + (int)age + " s old, starting the logon task");
                var psi = new ProcessStartInfo("schtasks.exe", "/Run /TN \"\\TVOS\\Supervisor\"") { UseShellExecute = false, CreateNoWindow = true };
                using (var p = Process.Start(psi)) { p.WaitForExit(15000); Log("schtasks exit " + p.ExitCode); }
            }
            catch (Exception e)
            {
                Log("check failed: " + e.Message);
            }
        }

        // ── Updates (see packages/watchdog/src/apply-update.ts) ─────────────────────
        // The applier normally settles an update within a few minutes and removes
        // update\pending.json. If that file is still there after 10 minutes, the update was
        // cut off half-way: if TV OS is up with its screen, it worked; otherwise this
        // service points C:\TVOS\current back at the version that ran before and starts it.

        private static string JsonString(string json, string key)
        {
            var m = System.Text.RegularExpressions.Regex.Match(json, "\"" + key + "\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"");
            return m.Success ? m.Groups[1].Value.Replace("\\\\", "\\").Replace("\\\"", "\"") : null;
        }

        private static int JsonInt(string json, string key)
        {
            var m = System.Text.RegularExpressions.Regex.Match(json, "\"" + key + "\"\\s*:\\s*(\\d+)");
            return m.Success ? int.Parse(m.Groups[1].Value) : -1;
        }

        /** The running version when TV OS answers with its screen connected, else null. */
        private static string HealthyVersion()
        {
            try
            {
                var req = (System.Net.HttpWebRequest)System.Net.WebRequest.Create("http://127.0.0.1:8420/api/health");
                req.Timeout = 5000;
                using (var res = req.GetResponse())
                using (var reader = new StreamReader(res.GetResponseStream()))
                {
                    string body = reader.ReadToEnd();
                    if (!body.Contains("\"ok\":true") || !body.Contains("\"shellConnected\":true")) return null;
                    return JsonString(body, "version") ?? "";
                }
            }
            catch { return null; }
        }

        private void RunHidden(string file, string args)
        {
            var psi = new ProcessStartInfo(file, args) { UseShellExecute = false, CreateNoWindow = true };
            using (var p = Process.Start(psi)) { p.WaitForExit(15000); Log(file + " " + args + " -> exit " + p.ExitCode); }
        }

        private bool RescueStuckUpdate()
        {
            string pending = Path.Combine(dataDir, "update", "pending.json");
            if (!File.Exists(pending)) return false;
            double minutes = (DateTime.UtcNow - File.GetLastWriteTimeUtc(pending)).TotalMinutes;
            if (minutes < 10) return false;
            string json = File.ReadAllText(pending);
            string root = JsonString(json, "root");
            int from = JsonInt(json, "from");
            int to = JsonInt(json, "to");
            string history = Path.Combine(dataDir, "update", "history.jsonl");
            long at = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
            if (root == null || from < 0 || to < 0)
            {
                Log("update\\pending.json is unreadable; removing it");
                File.Delete(pending);
                return false;
            }
            string running = HealthyVersion();
            if (running == to.ToString())
            {
                Log("update to version " + to + " was left unfinished but that version runs fine; settling it");
                File.AppendAllText(history, "{\"from\":" + from + ",\"to\":" + to + ",\"ok\":true,\"at\":" + at + "}" + Environment.NewLine);
                File.Delete(pending);
                return false;
            }
            if (running == from.ToString())
            {
                // The switch never started (the applier didn't run); the agent offers the update again.
                Log("update to version " + to + " never started; version " + from + " runs fine, leaving it");
                File.Delete(pending);
                return false;
            }
            Log("update to version " + to + " stuck for " + (int)minutes + " min; going back to version " + from);
            string link = Path.Combine(root, "current");
            string target = Path.Combine(root, "versions", from.ToString());
            if (Directory.Exists(target))
            {
                RunHidden("cmd.exe", "/c rmdir \"" + link + "\"");
                RunHidden("cmd.exe", "/c mklink /J \"" + link + "\" \"" + target + "\"");
            }
            else Log("version " + from + " is not on this PC any more; leaving the link alone");
            try { File.Delete(Path.Combine(dataDir, "stopped")); } catch { }
            File.Delete(pending);
            File.AppendAllText(history, "{\"from\":" + from + ",\"to\":" + to + ",\"ok\":false,\"at\":" + at + ",\"error\":\"The update was cut off; the watchdog went back to version " + from + "\"}" + Environment.NewLine);
            RunHidden("schtasks.exe", "/Run /TN \"\\TVOS\\Supervisor\"");
            lastKick = DateTime.UtcNow;
            return true;
        }

        public static void Main()
        {
            ServiceBase.Run(new TvosWatchdog());
        }
    }
}
