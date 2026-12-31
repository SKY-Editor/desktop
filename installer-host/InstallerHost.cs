using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

[assembly: AssemblyTitle("SKYEditor Installer")]
[assembly: AssemblyProduct("SKYEditor")]
[assembly: AssemblyCompany("SKY Studio")]
[assembly: AssemblyCopyright("Copyright © 2026 SKY Studio")]
[assembly: AssemblyFileVersion("1.0.0.0")]
[assembly: AssemblyInformationalVersion("Distant 1.0.0")]
[assembly: AssemblyVersion("1.0.0.0")]

namespace SkyEditorInstaller
{
    internal static class Program
    {
        private const string BootstrapDirName = "SKYEditorInstallerHost";
        private static readonly DateTime ProcessStart = DateTime.UtcNow;
        private static readonly string DebugLogPath = Environment.GetEnvironmentVariable("SKYEDITOR_HOST_DEBUG_LOG");

        internal static void Log(string message)
        {
            if (string.IsNullOrEmpty(DebugLogPath))
            {
                return;
            }
            try
            {
                File.AppendAllText(DebugLogPath,
                    DateTime.Now.ToString("HH:mm:ss.fff") + " +" +
                    (int)(DateTime.UtcNow - ProcessStart).TotalMilliseconds + "ms " + message + "\r\n",
                    Encoding.UTF8);
            }
            catch
            {
                // diagnostics only
            }
        }

        [STAThread]
        private static void Main()
        {
            Log("Main enter");
            string bootstrap = Path.Combine(Path.GetTempPath(), BootstrapDirName);
            Directory.CreateDirectory(bootstrap);
            ExtractResource("WebView2Loader.dll", Path.Combine(bootstrap, "WebView2Loader.dll"), true);
            ExtractResource("Microsoft.Web.WebView2.Core.dll", Path.Combine(bootstrap, "Microsoft.Web.WebView2.Core.dll"), true);
            ExtractResource("Microsoft.Web.WebView2.WinForms.dll", Path.Combine(bootstrap, "Microsoft.Web.WebView2.WinForms.dll"), true);
            NativeMethods.SetDllDirectory(bootstrap);
            Log("WebView2 dlls ready");
            AppDomain.CurrentDomain.AssemblyResolve += delegate(object sender, ResolveEventArgs args)
            {
                string name = new AssemblyName(args.Name).Name;
                string path = Path.Combine(bootstrap, name + ".dll");
                if (File.Exists(path))
                {
                    return Assembly.LoadFrom(path);
                }
                return null;
            };
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Log("Application config done");
            Application.Run(new InstallerHost());
        }

        internal static void ExtractResource(string name, string target, bool overwrite)
        {
            if (!overwrite && File.Exists(target) && new FileInfo(target).Length > 0)
            {
                return;
            }
            using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            {
                if (stream == null)
                {
                    throw new FileNotFoundException("Embedded resource missing: " + name);
                }
                using (FileStream file = new FileStream(target, FileMode.Create, FileAccess.Write, FileShare.Read))
                {
                    stream.CopyTo(file);
                }
            }
        }

        internal static string ReadResourceText(string name)
        {
            using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            {
                if (stream == null)
                {
                    return string.Empty;
                }
                using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
                {
                    return reader.ReadToEnd();
                }
            }
        }
    }

    internal static class NativeMethods
    {
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        internal static extern bool SetDllDirectory(string path);

        [DllImport("user32.dll")]
        internal static extern bool ReleaseCapture();

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        internal static extern IntPtr SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);

        [DllImport("dwmapi.dll")]
        internal static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

        internal const int WM_NCLBUTTONDOWN = 0xA1;
        internal const int HTCAPTION = 0x2;
        internal const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        internal const int DWMWCP_ROUND = 2;
    }

    internal sealed class InstallerHost : Form
    {
        private const int WindowWidth = 780;
        private const int WindowHeight = 520;
        private const string ProductName = "SKYEditor";
        private const string ExecutableName = "SKYEditor.exe";
        private const string UninstallerName = "Uninstall SKYEditor.exe";
        private const string UninstallKeyName = "925ea8cb-d4fa-5bc4-b9c8-90d85e4b48db";
        private const string TempFolderName = "SKYEditorInstaller";

        private readonly string tempRoot;
        private readonly string uiDirectory;
        private readonly float uiScale;
        private readonly JavaScriptSerializer json = new JavaScriptSerializer();
        private WebView2 webView;
        private NativeInstallerUi nativeUi;
        private bool installing;
        private string lastTargetDir;
        private string lastExePath;
        private string lastVersion;
        private string manifestJson;
        private string uiShim;
        private bool uiReady;

        internal InstallerHost()
        {
            tempRoot = Path.Combine(Path.GetTempPath(), TempFolderName);
            uiDirectory = Path.Combine(tempRoot, "ui");
            Directory.CreateDirectory(tempRoot);
            Program.Log("ctor: temp ready");

            using (Graphics screen = Graphics.FromHwnd(IntPtr.Zero))
            {
                uiScale = Math.Max(1f, screen.DpiX / 96f);
            }
            Program.Log("ctor: dpi ready");

            AutoScaleMode = AutoScaleMode.None;
            Text = "SKYEditor 安装程序";
            ClientSize = new Size(
                (int)Math.Round(WindowWidth * uiScale),
                (int)Math.Round(WindowHeight * uiScale));
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.None;
            MaximizeBox = false;
            MinimizeBox = true;
            ShowInTaskbar = true;
            BackColor = Color.White;
            DoubleBuffered = true;
            Program.Log("ctor: form props ready");
            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch
            {
                // icon is optional
            }
            Program.Log("ctor: icon ready");

            Load += OnLoad;
            FormClosed += OnFormClosed;
            Shown += OnShown;
            Program.Log("Form constructed " + ClientSize.Width + "x" + ClientSize.Height + " scale=" + uiScale);
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            ApplyScaledSize("handle created");
            ApplyRoundedCorners();
        }

        private void ApplyRoundedCorners()
        {
            if (!IsHandleCreated)
            {
                return;
            }
            int preference = NativeMethods.DWMWCP_ROUND;
            try
            {
                NativeMethods.DwmSetWindowAttribute(
                    Handle,
                    NativeMethods.DWMWA_WINDOW_CORNER_PREFERENCE,
                    ref preference,
                    sizeof(int));
            }
            catch
            {
                // Windows 10 and older do not support DWM corner preferences.
            }
        }

        protected override void WndProc(ref Message m)
        {
            const int WM_DPICHANGED = 0x02E0;
            bool isDpiChange = m.Msg == WM_DPICHANGED;
            base.WndProc(ref m);
            if (isDpiChange)
            {
                // WinForms rescales the form by the DPI ratio; we manage the size ourselves
                // so the WebView keeps a 1:1 pixel mapping with the CSS viewport.
                ApplyScaledSize("dpi changed");
            }
        }

        private void ApplyScaledSize(string reason)
        {
            Size target = new Size(
                (int)Math.Round(WindowWidth * uiScale),
                (int)Math.Round(WindowHeight * uiScale));
            if (ClientSize != target)
            {
                ClientSize = target;
            }
            Program.Log("size applied (" + reason + ") " + ClientSize.Width + "x" + ClientSize.Height);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            if (nativeUi != null)
            {
                nativeUi.Paint(e.Graphics);
                return;
            }
            base.OnPaint(e);
            if (uiReady)
            {
                return;
            }
            Graphics g = e.Graphics;
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.HighQuality;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
            int cx = ClientSize.Width / 2;
            int cy = ClientSize.Height / 2;
            try
            {
                if (Icon != null)
                {
                    using (Bitmap logo = Icon.ToBitmap())
                    {
                        int size = (int)Math.Round(64 * uiScale);
                        g.DrawImage(logo, cx - size / 2, cy - size - (int)Math.Round(56 * uiScale), size, size);
                    }
                }
            }
            catch
            {
                // logo is optional
            }
            using (Font title = new Font("Segoe UI", 18f, FontStyle.Bold))
            using (Font sub = new Font("Segoe UI", 9f))
            using (SolidBrush ink = new SolidBrush(Color.FromArgb(24, 24, 27)))
            using (SolidBrush gray = new SolidBrush(Color.FromArgb(128, 128, 136)))
            using (StringFormat format = new StringFormat())
            {
                format.Alignment = StringAlignment.Center;
                g.DrawString("SKYEditor", title, ink, new RectangleF(0, cy + 6 * uiScale, ClientSize.Width, 34 * uiScale), format);
                g.DrawString("正在启动安装程序…", sub, gray, new RectangleF(0, cy + 42 * uiScale, ClientSize.Width, 22 * uiScale), format);
            }
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            if (nativeUi != null)
            {
                nativeUi.HandleMouseMove(e.Location);
            }
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            if (nativeUi != null)
            {
                nativeUi.HandleMouseLeave();
            }
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (nativeUi != null)
            {
                nativeUi.HandleMouseDown(e);
            }
        }

        protected override void OnMouseWheel(MouseEventArgs e)
        {
            base.OnMouseWheel(e);
            if (nativeUi != null)
            {
                nativeUi.HandleMouseWheel(e);
            }
        }

        protected override void OnKeyDown(KeyEventArgs e)
        {
            base.OnKeyDown(e);
            if (nativeUi != null)
            {
                nativeUi.HandleKeyDown(e);
            }
        }

        protected override void OnKeyPress(KeyPressEventArgs e)
        {
            base.OnKeyPress(e);
            if (nativeUi != null)
            {
                nativeUi.HandleKeyPress(e);
            }
        }

        private void OnFormClosed(object sender, FormClosedEventArgs e)
        {
            try
            {
                if (webView != null)
                {
                    webView.Dispose();
                }
                if (nativeUi != null)
                {
                    nativeUi.Dispose();
                }
            }
            catch
            {
                // best effort
            }
        }

        private void OnLoad(object sender, EventArgs e)
        {
            try
            {
                Program.Log("Load begin");
                manifestJson = Program.ReadResourceText("manifest.json");
            }
            catch (Exception ex)
            {
                Program.Log("ERROR " + ex);
                MessageBox.Show(this, ex.Message, "SKYEditor 安装程序", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            }
        }

        private void OnShown(object sender, EventArgs e)
        {
            ApplyScaledSize("shown");
            Program.Log("Shown begin");

            if (IsNativeForced())
            {
                Program.Log("Native UI forced by environment");
                ShowNativeInstaller();
                return;
            }

            string runtimeVersion;
            if (!TryGetWebView2Runtime(out runtimeVersion))
            {
                Program.Log("WebView2 runtime unavailable at startup, using native UI");
                ShowNativeInstaller();
                return;
            }
            Program.Log("WebView2 runtime " + runtimeVersion);

            // 先把启动画面画出来，再创建 WebView2；避免 WebView2 初始化阻塞首帧绘制。
            Program.Log("splash refresh begin");
            Refresh();
            Program.Log("splash refresh done");
            BeginInvoke(new Action(InitializeWebView));
            Program.Log("webview init queued");
        }

        private static bool IsNativeForced()
        {
            string forced = Environment.GetEnvironmentVariable("SKYEDITOR_HOST_FORCE_NATIVE");
            return string.Equals(forced, "1", StringComparison.Ordinal)
                || string.Equals(forced, "true", StringComparison.OrdinalIgnoreCase);
        }

        private static bool TryGetWebView2Runtime(out string version)
        {
            try
            {
                version = CoreWebView2Environment.GetAvailableBrowserVersionString();
                return !string.IsNullOrEmpty(version);
            }
            catch
            {
                version = null;
                return false;
            }
        }

        private async void InitializeWebView()
        {
            string runtimeVersion;
            if (IsNativeForced() || !TryGetWebView2Runtime(out runtimeVersion))
            {
                Program.Log("WebView2 runtime unavailable, using native UI");
                ShowNativeInstaller();
                return;
            }

            try
            {
                Program.Log("WebView init begin");
                PrepareUiFiles();
                Program.Log("UI extracted");
                uiShim = Program.ReadResourceText("installer-api.js");

                webView = new WebView2();
                webView.Dock = DockStyle.Fill;
                webView.DefaultBackgroundColor = Color.White;
                CoreWebView2CreationProperties creation = new CoreWebView2CreationProperties();
                creation.UserDataFolder = Path.Combine(tempRoot, "webview");
                string browserArgs = Environment.GetEnvironmentVariable("SKYEDITOR_HOST_BROWSER_ARGS");
                if (!string.IsNullOrEmpty(browserArgs))
                {
                    creation.AdditionalBrowserArguments = browserArgs;
                }
                webView.CreationProperties = creation;
                webView.Visible = false;
                Controls.Add(webView);
                Program.Log("webview added");

                CoreWebView2Environment environment = null;
                string debugPort = Environment.GetEnvironmentVariable("SKYEDITOR_HOST_DEBUG_PORT");
                if (!string.IsNullOrEmpty(debugPort))
                {
                    environment = await CoreWebView2Environment.CreateAsync(null, creation.UserDataFolder,
                        new CoreWebView2EnvironmentOptions("--remote-debugging-port=" + debugPort + " --remote-allow-origins=*"));
                }
                await webView.EnsureCoreWebView2Async(environment);
                Program.Log("CoreWebView2 ready");
                webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
                webView.CoreWebView2.Settings.AreDevToolsEnabled = false;
                webView.CoreWebView2.Settings.IsZoomControlEnabled = false;
                try
                {
                    webView.CoreWebView2.Settings.IsNonClientRegionSupportEnabled = true;
                }
                catch
                {
                    // older runtime
                }
                webView.CoreWebView2.WebMessageReceived += OnWebMessage;
                webView.CoreWebView2.NavigationCompleted += delegate
                {
                    BeginInvoke(new Action(delegate
                    {
                        uiReady = true;
                        webView.Visible = true;
                        Invalidate();
                    }));
                };
                await webView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(uiShim);
                webView.CoreWebView2.Navigate(BuildUiUrl());
                Program.Log("Navigated");
            }
            catch (Exception ex)
            {
                Program.Log("WebView init failed, switching to native UI: " + ex);
                ShowNativeInstaller();
            }
        }

        private void ShowNativeInstaller()
        {
            if (nativeUi != null || IsDisposed)
            {
                return;
            }
            try
            {
                if (webView != null)
                {
                    try
                    {
                        Controls.Remove(webView);
                        webView.Dispose();
                    }
                    catch
                    {
                        // best effort
                    }
                    webView = null;
                }
                nativeUi = new NativeInstallerUi(this, uiScale);
                Program.Log("native: ctor returned");
                uiReady = true;
                Invalidate();
                Program.Log("Native fallback UI active");
            }
            catch (Exception ex)
            {
                Program.Log("Native fallback failed: " + ex);
                MessageBox.Show(this, ex.Message, "SKYEditor 安装程序", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            }
        }

        private void PrepareUiFiles()
        {
            if (Directory.Exists(uiDirectory))
            {
                try
                {
                    Directory.Delete(uiDirectory, true);
                }
                catch
                {
                    // a previous host may still be shutting down
                }
            }
            Directory.CreateDirectory(uiDirectory);
            using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("ui.zip"))
            {
                if (stream == null)
                {
                    throw new FileNotFoundException("Embedded UI missing");
                }
                using (ZipArchive archive = new ZipArchive(stream, ZipArchiveMode.Read))
                {
                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        string destination = Path.Combine(uiDirectory, entry.FullName.Replace('/', Path.DirectorySeparatorChar));
                        if (string.IsNullOrEmpty(entry.Name))
                        {
                            Directory.CreateDirectory(destination);
                            continue;
                        }
                        Directory.CreateDirectory(Path.GetDirectoryName(destination));
                        using (Stream input = entry.Open())
                        using (FileStream output = new FileStream(destination, FileMode.Create, FileAccess.Write, FileShare.Read))
                        {
                            input.CopyTo(output);
                        }
                    }
                }
            }
        }

        private string BuildUiUrl()
        {
            Dictionary<string, object> manifest = ParseObject(manifestJson);
            string display = GetString(manifest, "displayVersion", "Distant 1.0.0 内测版");
            string numeric = GetString(manifest, "version", "1.0.0");
            string locale = CultureInfo.CurrentUICulture.Name;
            string culture = CultureInfo.CurrentCulture.Name;
            string languages = locale;
            if (!string.IsNullOrEmpty(culture) && culture != locale)
            {
                languages += "," + culture;
            }
            if (!languages.StartsWith("zh", StringComparison.OrdinalIgnoreCase))
            {
                languages += ",zh-CN";
            }
            string url = new Uri(Path.Combine(uiDirectory, "index.html")).AbsoluteUri;
            return url + "?displayVersion=" + Uri.EscapeDataString(display)
                + "&version=" + Uri.EscapeDataString(numeric)
                + "&systemLocale=" + Uri.EscapeDataString(locale)
                + "&systemLanguages=" + Uri.EscapeDataString(languages);
        }

        private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            Dictionary<string, object> message;
            try
            {
                message = ParseObject(e.WebMessageAsJson);
            }
            catch
            {
                return;
            }

            string type = GetString(message, "type", string.Empty);
            string id = GetString(message, "id", string.Empty);
            Dictionary<string, object> payload = GetObject(message, "payload");

            try
            {
                switch (type)
                {
                    case "minimize":
                        WindowState = FormWindowState.Minimized;
                        break;
                    case "restore":
                        WindowState = FormWindowState.Normal;
                        Activate();
                        break;
                    case "close":
                        Close();
                        break;
                    case "drag-window":
                        NativeMethods.ReleaseCapture();
                        NativeMethods.SendMessage(Handle, NativeMethods.WM_NCLBUTTONDOWN, NativeMethods.HTCAPTION, 0);
                        break;
                    case "windowState":
                        Reply(id, WindowStateResult());
                        break;
                    case "environment":
                        Reply(id, EnvironmentResult());
                        break;
                    case "chooseDirectory":
                        Reply(id, ChooseDirectory(GetString(payload, "path", string.Empty)));
                        break;
                    case "ensureDirectory":
                        Reply(id, EnsureDirectory(GetString(payload, "path", string.Empty)));
                        break;
                    case "openFolder":
                        Reply(id, OpenFolder(GetString(payload, "path", string.Empty)));
                        break;
                    case "install":
                        HandleInstall(id, payload);
                        break;
                    case "finish":
                        HandleFinish(payload);
                        break;
                }
            }
            catch (Exception ex)
            {
                if (!string.IsNullOrEmpty(id))
                {
                    ReplyError(id, ex.Message);
                }
            }
        }

        private Dictionary<string, object> WindowStateResult()
        {
            return new Dictionary<string, object>
            {
                {"available", true},
                {"isMinimized", WindowState == FormWindowState.Minimized},
                {"isVisible", Visible},
                {"isFocused", ContainsFocus},
                {"bounds", new Dictionary<string, object>
                    {
                        {"x", Left}, {"y", Top}, {"width", Width}, {"height", Height}
                    }
                }
            };
        }

        internal string NativeDisplayVersion
        {
            get
            {
                Dictionary<string, object> manifest = ParseObject(manifestJson);
                return GetString(manifest, "displayVersion", "Distant 1.0.0 内测版");
            }
        }

        internal string NativeVersion
        {
            get
            {
                Dictionary<string, object> manifest = ParseObject(manifestJson);
                return GetString(manifest, "version", "1.0.0");
            }
        }

        private string PerUserInstallPath()
        {
            return Directory.Exists("E:\\")
                ? "E:\\SKYEditor"
                : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", ProductName);
        }

        private string AllUsersInstallPath()
        {
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), ProductName);
        }

        internal string NativePerUserPath
        {
            get { return PerUserInstallPath(); }
        }

        internal string NativeAllUsersPath
        {
            get { return AllUsersInstallPath(); }
        }

        internal string NativeChooseDirectory(string currentPath)
        {
            Dictionary<string, object> result = ChooseDirectory(currentPath);
            if (!GetBool(result, "ok", false))
            {
                return string.Empty;
            }
            return GetString(result, "path", string.Empty);
        }

        internal Dictionary<string, object> NativeEnsureDirectory(string targetPath)
        {
            return EnsureDirectory(targetPath);
        }

        internal void NativeOpenFolder(string targetPath)
        {
            Dictionary<string, object> result = OpenFolder(targetPath);
            if (!GetBool(result, "ok", false))
            {
                string error = GetString(result, "error", "无法打开安装目录");
                MessageBox.Show(this, error, "SKYEditor 安装程序", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        internal void NativeFinish(bool launch)
        {
            HandleFinish(new Dictionary<string, object> {{"launch", launch}});
        }

        internal void NativeInstall(Dictionary<string, object> payload, Action<Dictionary<string, object>, string> completed)
        {
            RunNativeInstall(payload, completed);
        }

        private async void RunNativeInstall(Dictionary<string, object> payload, Action<Dictionary<string, object>, string> completed)
        {
            if (installing)
            {
                if (completed != null)
                {
                    completed(null, "安装正在进行中");
                }
                return;
            }
            installing = true;
            Dictionary<string, object> result = null;
            string error = null;
            try
            {
                result = await Task.Run(() => Install(payload));
            }
            catch (Exception ex)
            {
                error = ex.Message;
            }
            finally
            {
                installing = false;
            }
            if (IsDisposed)
            {
                return;
            }
            if (completed != null)
            {
                completed(result, error);
            }
        }

        internal void BeginWindowDrag()
        {
            NativeMethods.ReleaseCapture();
            NativeMethods.SendMessage(Handle, NativeMethods.WM_NCLBUTTONDOWN, NativeMethods.HTCAPTION, 0);
        }

        private Dictionary<string, object> EnvironmentResult()
        {
            Dictionary<string, object> manifest = ParseObject(manifestJson);
            return new Dictionary<string, object>
            {
                {"version", GetString(manifest, "version", "1.0.0")},
                {"displayVersion", GetString(manifest, "displayVersion", "Distant 1.0.0 内测版")},
                {"expectedBytes", GetLong(manifest, "expectedBytes", 0)},
                {"perUserPath", PerUserInstallPath()},
                {"allUsersPath", AllUsersInstallPath()}
            };
        }

        private Dictionary<string, object> ChooseDirectory(string currentPath)
        {
            using (FolderBrowserDialog dialog = new FolderBrowserDialog())
            {
                dialog.Description = "选择 SKYEditor 安装目录";
                dialog.ShowNewFolderButton = true;
                if (!string.IsNullOrEmpty(currentPath) && Directory.Exists(currentPath))
                {
                    dialog.SelectedPath = currentPath;
                }
                DialogResult result = dialog.ShowDialog(this);
                if (result != DialogResult.OK)
                {
                    return new Dictionary<string, object> {{"ok", false}, {"canceled", true}};
                }
                return new Dictionary<string, object> {{"ok", true}, {"path", dialog.SelectedPath}};
            }
        }

        private Dictionary<string, object> EnsureDirectory(string targetPath)
        {
            if (string.IsNullOrWhiteSpace(targetPath))
            {
                return new Dictionary<string, object> {{"ok", false}, {"error", "安装目录为空"}};
            }
            if (!Path.IsPathRooted(targetPath))
            {
                return new Dictionary<string, object> {{"ok", false}, {"error", "安装目录必须是绝对路径"}};
            }
            string fullPath;
            try
            {
                fullPath = Path.GetFullPath(targetPath);
            }
            catch (Exception ex)
            {
                return new Dictionary<string, object> {{"ok", false}, {"error", ex.Message}};
            }
            bool created = !Directory.Exists(fullPath);
            Directory.CreateDirectory(fullPath);
            return new Dictionary<string, object> {{"ok", true}, {"created", created}, {"path", fullPath}};
        }

        private Dictionary<string, object> OpenFolder(string targetPath)
        {
            if (string.IsNullOrWhiteSpace(targetPath) || !Directory.Exists(targetPath))
            {
                return new Dictionary<string, object> {{"ok", false}, {"error", "安装目录不存在"}};
            }
            Process.Start("explorer.exe", "\"" + targetPath + "\"");
            return new Dictionary<string, object> {{"ok", true}};
        }

        private async void HandleInstall(string id, Dictionary<string, object> payload)
        {
            if (installing)
            {
                ReplyError(id, "安装正在进行中");
                return;
            }
            installing = true;
            try
            {
                Dictionary<string, object> result = await Task.Run(() => Install(payload));
                Reply(id, result);
            }
            catch (Exception ex)
            {
                ReplyError(id, ex.Message);
            }
            finally
            {
                installing = false;
            }
        }

        private Dictionary<string, object> Install(Dictionary<string, object> payload)
        {
            string targetPath = GetString(payload, "targetPath", string.Empty).Trim();
            if (string.IsNullOrEmpty(targetPath) || !Path.IsPathRooted(targetPath))
            {
                return new Dictionary<string, object> {{"ok", false}, {"error", "安装目录无效"}};
            }
            string targetDir;
            try
            {
                targetDir = Path.GetFullPath(targetPath);
                Directory.CreateDirectory(targetDir);
            }
            catch (Exception ex)
            {
                return new Dictionary<string, object> {{"ok", false}, {"error", "无法创建安装目录：" + ex.Message}};
            }

            bool perUser = GetBool(payload, "perUser", true);
            SendProgress(1, "prepare");
            CloseRunningEditor();
            SendProgress(2, "prepare");

            long totalBytes;
            try
            {
                totalBytes = PayloadSize();
            }
            catch (Exception ex)
            {
                return new Dictionary<string, object> {{"ok", false}, {"error", "无法读取安装数据：" + ex.Message}};
            }
            try
            {
                DriveInfo drive = new DriveInfo(Path.GetPathRoot(targetDir));
                if (totalBytes > 0 && drive.AvailableFreeSpace < totalBytes + 64L * 1024 * 1024)
                {
                    return new Dictionary<string, object>
                    {
                        {"ok", false},
                        {"error", "目标磁盘空间不足，至少需要 " + (totalBytes / 1024 / 1024 + 64) + " MB 可用空间"}
                    };
                }
            }
            catch
            {
                // free space check is best effort
            }

            try
            {
                ExtractPayload(targetDir, totalBytes);
            }
            catch (Exception ex)
            {
                return new Dictionary<string, object> {{"ok", false}, {"error", "写入安装文件失败：" + ex.Message}};
            }

            SendProgress(86, "shortcut");
            InstallUninstaller(targetDir);
            CreateShortcuts(targetDir, GetBool(payload, "desktopShortcut", true), GetBool(payload, "startMenu", true));

            SendProgress(92, "assoc");
            if (GetBool(payload, "associations", true))
            {
                RegisterAssociations(targetDir);
            }
            else
            {
                RemoveAssociations();
            }

            SendProgress(96, "uninstall");
            WriteUninstallRegistry(targetDir, perUser);
            WriteEditorLocale(GetString(payload, "editorLanguage", "system"));

            string exePath = Path.Combine(targetDir, ExecutableName);
            bool exists = File.Exists(exePath);
            if (!exists)
            {
                return new Dictionary<string, object> {{"ok", false}, {"error", "安装完成后未找到 " + ExecutableName}};
            }
            SendProgress(100, "done");
            Dictionary<string, object> manifest = ParseObject(manifestJson);
            lastTargetDir = targetDir;
            lastExePath = exePath;
            lastVersion = GetString(manifest, "displayVersion", "Distant 1.0.0 内测版");
            return new Dictionary<string, object>
            {
                {"ok", true},
                {"targetDir", targetDir},
                {"exePath", exePath},
                {"exists", exists},
                {"version", lastVersion}
            };
        }

        private static long PayloadSize()
        {
            using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.zip"))
            {
                if (stream == null)
                {
                    return 0;
                }
                using (ZipArchive archive = new ZipArchive(stream, ZipArchiveMode.Read))
                {
                    long total = 0;
                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        total += entry.Length;
                    }
                    return total;
                }
            }
        }

        private void ExtractPayload(string targetDir, long totalBytes)
        {
            using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.zip"))
            {
                if (stream == null)
                {
                    throw new FileNotFoundException("安装数据缺失");
                }
                using (ZipArchive archive = new ZipArchive(stream, ZipArchiveMode.Read))
                {
                    byte[] buffer = new byte[1024 * 256];
                    long done = 0;
                    int sinceReport = 0;
                    DateTime lastReport = DateTime.UtcNow;
                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        string relative = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
                        string destination = Path.Combine(targetDir, relative);
                        if (string.IsNullOrEmpty(entry.Name))
                        {
                            Directory.CreateDirectory(destination);
                            continue;
                        }
                        Directory.CreateDirectory(Path.GetDirectoryName(destination));
                        using (Stream input = entry.Open())
                        using (FileStream output = new FileStream(destination, FileMode.Create, FileAccess.Write, FileShare.None, buffer.Length))
                        {
                            int read;
                            while ((read = input.Read(buffer, 0, buffer.Length)) > 0)
                            {
                                output.Write(buffer, 0, read);
                                done += read;
                            }
                        }
                        sinceReport += 1;
                        if (sinceReport >= 6 || (DateTime.UtcNow - lastReport).TotalMilliseconds > 120)
                        {
                            sinceReport = 0;
                            lastReport = DateTime.UtcNow;
                            double ratio = totalBytes > 0 ? Math.Min(1d, (double)done / (double)totalBytes) : 0d;
                            SendProgress(4 + ratio * 80, "extract");
                        }
                    }
                }
            }
        }

        private void InstallUninstaller(string targetDir)
        {
            try
            {
                Program.ExtractResource("uninstaller.exe", Path.Combine(targetDir, UninstallerName), true);
            }
            catch
            {
                // uninstaller is best effort
            }
        }

        private void CreateShortcuts(string targetDir, bool desktopShortcut, bool startMenu)
        {
            string exePath = Path.Combine(targetDir, ExecutableName);
            string desktop = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), ProductName + ".lnk");
            string programs = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                "Microsoft", "Windows", "Start Menu", "Programs", ProductName + ".lnk");
            string startMenuFolder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                "Microsoft", "Windows", "Start Menu", "Programs", ProductName, ProductName + ".lnk");

            if (desktopShortcut)
            {
                CreateShortcut(desktop, exePath, targetDir);
            }
            else
            {
                TryDeleteFile(desktop);
            }
            if (startMenu)
            {
                CreateShortcut(programs, exePath, targetDir);
            }
            else
            {
                TryDeleteFile(programs);
                TryDeleteFile(startMenuFolder);
            }
        }

        private static void CreateShortcut(string linkPath, string targetExe, string workDir)
        {
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(linkPath));
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null)
                {
                    return;
                }
                object shell = Activator.CreateInstance(shellType);
                object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { linkPath });
                Type shortcutType = shortcut.GetType();
                shortcutType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetExe });
                shortcutType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { workDir });
                shortcutType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { targetExe + ",0" });
                shortcutType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { ProductName });
                shortcutType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, new object[0]);
                Marshal.ReleaseComObject(shortcut);
                Marshal.ReleaseComObject(shell);
            }
            catch
            {
                // shortcuts are best effort
            }
        }

        private void RegisterAssociations(string targetDir)
        {
            try
            {
                string exePath = Path.Combine(targetDir, ExecutableName);
                string[][] map = new string[][]
                {
                    new string[] { ".sb3", "Scratch 3 Project" },
                    new string[] { ".sb2", "Scratch 2 Project" },
                    new string[] { ".sb", "Scratch 1 Project" }
                };
                foreach (string[] item in map)
                {
                    using (RegistryKey ext = Registry.CurrentUser.CreateSubKey("Software\\Classes\\" + item[0]))
                    {
                        if (ext != null)
                        {
                            ext.SetValue(null, item[1]);
                        }
                    }
                    using (RegistryKey progId = Registry.CurrentUser.CreateSubKey("Software\\Classes\\" + item[1]))
                    {
                        if (progId != null)
                        {
                            progId.SetValue(null, item[1]);
                        }
                    }
                    using (RegistryKey command = Registry.CurrentUser.CreateSubKey("Software\\Classes\\" + item[1] + "\\shell\\open\\command"))
                    {
                        if (command != null)
                        {
                            command.SetValue(null, "\"" + exePath + "\" \"%1\"");
                        }
                    }
                }
            }
            catch
            {
                // associations are best effort
            }
        }

        private void WriteUninstallRegistry(string targetDir, bool perUser)
        {
            try
            {
                Dictionary<string, object> manifest = ParseObject(manifestJson);
                string version = GetString(manifest, "version", "1.0.0");
                string exePath = Path.Combine(targetDir, ExecutableName);
                string uninstaller = Path.Combine(targetDir, UninstallerName);
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\" + UninstallKeyName))
                {
                    if (key == null)
                    {
                        return;
                    }
                    key.SetValue("DisplayName", ProductName + " " + version);
                    key.SetValue("DisplayVersion", version);
                    key.SetValue("DisplayIcon", exePath + ",0");
                    key.SetValue("Publisher", ProductName);
                    key.SetValue("InstallLocation", targetDir);
                    key.SetValue("UninstallString", "\"" + uninstaller + "\"");
                    key.SetValue("QuietUninstallString", "\"" + uninstaller + "\" /S");
                    key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                    key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                    key.SetValue("InstallDate", DateTime.Now.ToString("yyyyMMdd"));
                    long size = DirectorySize(targetDir);
                    if (size > 0)
                    {
                        key.SetValue("EstimatedSize", (int)Math.Max(1, size / 1024), RegistryValueKind.DWord);
                    }
                }
            }
            catch
            {
                // registry is best effort
            }
        }

        private static void TryDeleteFile(string path)
        {
            try { if (File.Exists(path)) File.Delete(path); } catch { }
        }

        private void CloseRunningEditor()
        {
            try
            {
                foreach (Process process in Process.GetProcessesByName("SKYEditor"))
                {
                    try { process.Kill(); } catch { }
                }
                for (int i = 0; i < 12; i++)
                {
                    System.Threading.Thread.Sleep(500);
                    if (Process.GetProcessesByName("SKYEditor").Length == 0)
                    {
                        return;
                    }
                }
                foreach (Process process in Process.GetProcessesByName("SKYEditor"))
                {
                    try { process.Kill(); } catch { }
                }
            }
            catch
            {
                // best effort
            }
        }

        private void RemoveShortcuts()
        {
            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            TryDeleteFile(Path.Combine(desktop, ProductName + ".lnk"));
            TryDeleteFile(Path.Combine(appData, "Microsoft", "Windows", "Start Menu", "Programs", ProductName + ".lnk"));
            TryDeleteFile(Path.Combine(appData, "Microsoft", "Windows", "Start Menu", "Programs", ProductName, ProductName + ".lnk"));
        }

        private void RemoveAssociations()
        {
            try
            {
                string[] names = new string[] {"Scratch 3 Project", "Scratch 2 Project", "Scratch 1 Project"};
                foreach (string name in names)
                {
                    using (RegistryKey command = Registry.CurrentUser.OpenSubKey("Software\\Classes\\" + name + "\\shell\\open\\command"))
                    {
                        if (command == null)
                        {
                            continue;
                        }
                        string value = Convert.ToString(command.GetValue(null));
                        if (value == null || value.IndexOf(ExecutableName, StringComparison.OrdinalIgnoreCase) < 0)
                        {
                            continue;
                        }
                    }
                    try { Registry.CurrentUser.DeleteSubKeyTree("Software\\Classes\\" + name, false); } catch { }
                }
            }
            catch
            {
                // best effort
            }
        }

        private void WriteEditorLocale(string locale)
        {
            if (string.IsNullOrEmpty(locale) || locale == "system")
            {
                return;
            }
            try
            {
                string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), ProductName);
                Directory.CreateDirectory(dir);
                string file = Path.Combine(dir, "tw_config.json");
                Dictionary<string, object> parsed = null;
                try
                {
                    if (File.Exists(file))
                    {
                        parsed = ParseObject(File.ReadAllText(file));
                    }
                }
                catch
                {
                    parsed = null;
                }
                if (parsed == null)
                {
                    parsed = new Dictionary<string, object>();
                }
                parsed["v2"] = new Dictionary<string, object> {{"locale", locale}};
                File.WriteAllText(file, json.Serialize(parsed), Encoding.UTF8);
            }
            catch
            {
                // best effort
            }
        }

        private void HandleFinish(Dictionary<string, object> payload)
        {
            if (lastExePath != null && File.Exists(lastExePath) && GetBool(payload, "launch", true))
            {
                try
                {
                    ProcessStartInfo info = new ProcessStartInfo(lastExePath);
                    info.UseShellExecute = true;
                    info.WorkingDirectory = lastTargetDir;
                    Process.Start(info);
                }
                catch
                {
                    // best effort
                }
            }
            Close();
        }

        private void SendProgress(double percent, string stage)
        {
            if (nativeUi != null)
            {
                nativeUi.UpdateProgressFromHost(percent, stage);
            }
            Post(new Dictionary<string, object>
            {
                {"type", "progress"},
                {"payload", new Dictionary<string, object>
                    {
                        {"percent", Math.Max(0, Math.Min(100, percent))},
                        {"stage", stage}
                    }
                }
            });
        }

        private void Reply(string id, Dictionary<string, object> result)
        {
            if (string.IsNullOrEmpty(id))
            {
                return;
            }
            Post(new Dictionary<string, object> {{"id", id}, {"result", result ?? new Dictionary<string, object>()}});
        }

        private void ReplyError(string id, string error)
        {
            if (string.IsNullOrEmpty(id))
            {
                return;
            }
            Post(new Dictionary<string, object> {{"id", id}, {"error", error ?? "未知错误"}});
        }

        private void Post(Dictionary<string, object> message)
        {
            if (InvokeRequired)
            {
                try
                {
                    BeginInvoke(new Action(delegate { Post(message); }));
                }
                catch
                {
                    // window may be closing
                }
                return;
            }
            if (IsDisposed || webView == null || webView.CoreWebView2 == null)
            {
                return;
            }
            string payload = json.Serialize(message);
            try
            {
                webView.CoreWebView2.PostWebMessageAsJson(payload);
            }
            catch
            {
                // window may be closing
            }
        }

        private Dictionary<string, object> ParseObject(string text)
        {
            if (string.IsNullOrEmpty(text))
            {
                return new Dictionary<string, object>();
            }
            Dictionary<string, object> result = json.Deserialize<Dictionary<string, object>>(text);
            return result ?? new Dictionary<string, object>();
        }

        private static string GetString(Dictionary<string, object> source, string key, string fallback)
        {
            if (source == null)
            {
                return fallback;
            }
            object value;
            if (source.TryGetValue(key, out value) && value != null)
            {
                return Convert.ToString(value);
            }
            return fallback;
        }

        private static bool GetBool(Dictionary<string, object> source, string key, bool fallback)
        {
            if (source == null)
            {
                return fallback;
            }
            object value;
            if (source.TryGetValue(key, out value) && value != null)
            {
                try { return Convert.ToBoolean(value); } catch { }
            }
            return fallback;
        }

        private static long GetLong(Dictionary<string, object> source, string key, long fallback)
        {
            if (source == null)
            {
                return fallback;
            }
            object value;
            if (source.TryGetValue(key, out value) && value != null)
            {
                try { return Convert.ToInt64(value); } catch { }
            }
            return fallback;
        }

        private static Dictionary<string, object> GetObject(Dictionary<string, object> source, string key)
        {
            if (source == null)
            {
                return new Dictionary<string, object>();
            }
            object value;
            if (source.TryGetValue(key, out value))
            {
                Dictionary<string, object> result = value as Dictionary<string, object>;
                if (result != null)
                {
                    return result;
                }
            }
            return new Dictionary<string, object>();
        }

        private static long DirectorySize(string dir)
        {
            try
            {
                if (!Directory.Exists(dir))
                {
                    return 0;
                }
                long total = 0;
                foreach (string file in Directory.EnumerateFiles(dir, "*", SearchOption.AllDirectories))
                {
                    try { total += new FileInfo(file).Length; } catch { }
                }
                return total;
            }
            catch
            {
                return 0;
            }
        }

        private static void TryDelete(string path)
        {
            try { if (Directory.Exists(path)) Directory.Delete(path, true); } catch { }
        }
    }
}
