using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("SKYEditor Uninstaller")]
[assembly: AssemblyProduct("SKYEditor")]
[assembly: AssemblyFileVersion("1.0.0.0")]
[assembly: AssemblyVersion("1.0.0.0")]

namespace SkyEditorUninstaller
{
    internal static class Program
    {
        private const string ProductName = "SKYEditor";
        private const string ExecutableName = "SKYEditor.exe";
        private const string UninstallKeyName = "925ea8cb-d4fa-5bc4-b9c8-90d85e4b48db";

        [STAThread]
        private static void Main(string[] args)
        {
            bool silent = false;
            foreach (string arg in args)
            {
                if (string.Equals(arg, "/S", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(arg, "--silent", StringComparison.OrdinalIgnoreCase))
                {
                    silent = true;
                }
            }

            string self = Assembly.GetExecutingAssembly().Location;
            string installDir = Path.GetDirectoryName(self);
            if (string.IsNullOrEmpty(installDir))
            {
                installDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
            }

            if (!silent)
            {
                DialogResult answer = MessageBox.Show(
                    "确定要卸载 " + ProductName + " 吗？\r\n\r\n安装位置：" + installDir +
                    "\r\n\r\n你的项目文件和个人设置不会被删除。",
                    ProductName + " 卸载",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question,
                    MessageBoxDefaultButton.Button2);
                if (answer != DialogResult.Yes)
                {
                    return;
                }
            }

            CloseRunningEditor();
            TryRemoveShortcuts();
            TryRemoveAssociations(installDir);
            try
            {
                Registry.CurrentUser.DeleteSubKeyTree(
                    "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\" + UninstallKeyName, false);
            }
            catch
            {
                // best effort
            }

            DeleteInstallFiles(installDir, self);
            ScheduleSelfDelete(installDir, self);

            if (!silent)
            {
                MessageBox.Show(ProductName + " 已卸载。", ProductName, MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
        }

        private static void CloseRunningEditor()
        {
            try
            {
                foreach (Process process in Process.GetProcessesByName("SKYEditor"))
                {
                    try { process.Kill(); } catch { }
                }
                for (int i = 0; i < 10; i++)
                {
                    if (Process.GetProcessesByName("SKYEditor").Length == 0)
                    {
                        return;
                    }
                    System.Threading.Thread.Sleep(400);
                }
            }
            catch
            {
                // best effort
            }
        }

        private static void TryRemoveShortcuts()
        {
            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            TryDeleteFile(Path.Combine(desktop, ProductName + ".lnk"));
            TryDeleteFile(Path.Combine(appData, "Microsoft", "Windows", "Start Menu", "Programs", ProductName + ".lnk"));
            TryDeleteFile(Path.Combine(appData, "Microsoft", "Windows", "Start Menu", "Programs", ProductName, ProductName + ".lnk"));
        }

        private static void TryRemoveAssociations(string installDir)
        {
            try
            {
                string exePath = Path.Combine(installDir, ExecutableName);
                string[] progIds = new string[] { "Scratch 3 Project", "Scratch 2 Project", "Scratch 1 Project" };
                foreach (string progId in progIds)
                {
                    bool ours = false;
                    using (RegistryKey command = Registry.CurrentUser.OpenSubKey("Software\\Classes\\" + progId + "\\shell\\open\\command"))
                    {
                        if (command != null)
                        {
                            string value = Convert.ToString(command.GetValue(null));
                            ours = value != null && value.IndexOf(exePath, StringComparison.OrdinalIgnoreCase) >= 0;
                        }
                    }
                    if (ours)
                    {
                        try { Registry.CurrentUser.DeleteSubKeyTree("Software\\Classes\\" + progId, false); } catch { }
                    }
                }
            }
            catch
            {
                // best effort
            }
        }

        private static void DeleteInstallFiles(string installDir, string self)
        {
            try
            {
                foreach (string file in Directory.GetFiles(installDir, "*", SearchOption.AllDirectories))
                {
                    if (string.Equals(file, self, StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }
                    try { File.SetAttributes(file, FileAttributes.Normal); } catch { }
                    try { File.Delete(file); } catch { }
                }
                foreach (string dir in Directory.GetDirectories(installDir, "*", SearchOption.AllDirectories))
                {
                    try { Directory.Delete(dir, true); } catch { }
                }
            }
            catch
            {
                // best effort
            }
        }

        private static void ScheduleSelfDelete(string installDir, string self)
        {
            try
            {
                string script = Path.Combine(Path.GetTempPath(), "skyeditor-uninstall-" + Guid.NewGuid().ToString("N") + ".cmd");
                StringBuilder builder = new StringBuilder();
                builder.AppendLine("@echo off");
                builder.AppendLine(":wait");
                builder.AppendLine("timeout /t 1 /nobreak >nul 2>&1");
                builder.AppendLine("del /f /q \"" + self + "\" >nul 2>&1");
                builder.AppendLine("if exist \"" + self + "\" goto wait");
                builder.AppendLine("rmdir /s /q \"" + installDir + "\" >nul 2>&1");
                builder.AppendLine("del /f /q \"%~f0\" >nul 2>&1");
                File.WriteAllText(script, builder.ToString(), Encoding.Default);

                ProcessStartInfo info = new ProcessStartInfo();
                info.FileName = "cmd.exe";
                info.Arguments = "/c \"" + script + "\"";
                info.UseShellExecute = false;
                info.CreateNoWindow = true;
                info.WindowStyle = ProcessWindowStyle.Hidden;
                Process.Start(info);
            }
            catch
            {
                // best effort
            }
        }

        private static void TryDeleteFile(string path)
        {
            try { if (File.Exists(path)) File.Delete(path); } catch { }
        }
    }
}
