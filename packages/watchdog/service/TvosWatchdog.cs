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

        public static void Main()
        {
            ServiceBase.Run(new TvosWatchdog());
        }
    }
}
