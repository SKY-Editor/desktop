using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Windows.Forms;

namespace SkyEditorInstaller
{
    internal static class NativeGdi
    {
        [StructLayout(LayoutKind.Sequential)]
        internal struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        internal struct SIZE
        {
            public int cx;
            public int cy;
        }

        [DllImport("gdi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        internal static extern IntPtr CreateFontW(int cHeight, int cWidth, int cEscapement, int cOrientation,
            int cWeight, uint bItalic, uint bUnderline, uint bStrikeOut, uint iCharSet, uint iOutPrecision,
            uint iClipPrecision, uint iQuality, uint iPitchAndFamily, string pszFaceName);

        [DllImport("gdi32.dll")]
        internal static extern bool DeleteObject(IntPtr hObject);

        [DllImport("gdi32.dll")]
        internal static extern IntPtr SelectObject(IntPtr hdc, IntPtr hObject);

        [DllImport("gdi32.dll")]
        internal static extern uint SetTextColor(IntPtr hdc, uint color);

        [DllImport("gdi32.dll")]
        internal static extern int SetBkMode(IntPtr hdc, int mode);

        [DllImport("gdi32.dll", CharSet = CharSet.Unicode)]
        internal static extern bool GetTextExtentPoint32W(IntPtr hdc, string lpString, int c, out SIZE psizl);

        [DllImport("gdi32.dll")]
        internal static extern int SaveDC(IntPtr hdc);

        [DllImport("gdi32.dll")]
        internal static extern bool RestoreDC(IntPtr hdc, int nSavedDC);

        [DllImport("gdi32.dll")]
        internal static extern int IntersectClipRect(IntPtr hdc, int left, int top, int right, int bottom);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        internal static extern int DrawTextExW(IntPtr hdc, string lpchText, int cchText, ref RECT lprc,
            uint dwDTFormat, IntPtr lpDTParams);

        internal const uint DT_CENTER = 0x0001;
        internal const uint DT_RIGHT = 0x0002;
        internal const uint DT_VCENTER = 0x0004;
        internal const uint DT_WORDBREAK = 0x0010;
        internal const uint DT_SINGLELINE = 0x0020;
        internal const uint DT_CALCRECT = 0x0400;
        internal const uint DT_NOPREFIX = 0x0800;
        internal const uint DT_EDITCONTROL = 0x2000;
        internal const uint DT_END_ELLIPSIS = 0x8000;
    }

    /// <summary>
    /// Native WinForms fallback for machines without a WebView2 Runtime.
    /// The installer must never require an external runtime to show its window.
    /// Text is rendered through GDI so startup does not pay the GDI+ font
    /// collection initialization cost (seconds on machines with many fonts).
    /// </summary>
    internal sealed class NativeInstallerUi : IDisposable
    {
        private const int PAGE_WELCOME = 0;
        private const int PAGE_LICENSE = 1;
        private const int PAGE_PATH = 2;
        private const int PAGE_LANGUAGE = 3;
        private const int PAGE_OPTIONS = 4;
        private const int PAGE_PROGRESS = 5;
        private const int PAGE_FINISH = 6;

        private static readonly string[] StepLabels = new string[]
        {
            "首页", "协议", "位置", "语言", "选项", "安装", "完成"
        };

        private static readonly string[] LanguageNames = new string[]
        {
            "跟随系统", "简体中文", "繁體中文", "English", "日本語", "한국어",
            "Español (España)", "Français", "Deutsch", "Русский", "Português"
        };

        private static readonly string[] LanguageCodes = new string[]
        {
            "system", "zh-cn", "zh-tw", "en", "ja", "ko", "es", "fr", "de", "ru", "pt"
        };

        private static readonly string[] StageLabels = new string[]
        {
            "解压文件", "创建快捷方式", "注册关联", "写入卸载信息", "完成"
        };

        private static readonly Color CText = Color.FromArgb(25, 27, 32);
        private static readonly Color CMuted = Color.FromArgb(116, 123, 134);
        private static readonly Color CFaint = Color.FromArgb(160, 166, 176);
        private static readonly Color CLede = Color.FromArgb(108, 115, 126);
        private static readonly Color CBorder = Color.FromArgb(231, 233, 238);
        private static readonly Color CBorderStrong = Color.FromArgb(217, 221, 228);
        private static readonly Color CAccent = Color.FromArgb(64, 131, 251);
        private static readonly Color CAccentStrong = Color.FromArgb(47, 111, 224);
        private static readonly Color CAccentSoft = Color.FromArgb(238, 244, 255);
        private static readonly Color CCard = Color.FromArgb(247, 248, 250);
        private static readonly Color CSuccess = Color.FromArgb(31, 157, 97);
        private static readonly Color CDanger = Color.FromArgb(214, 69, 69);
        private static readonly Color CTrack = Color.FromArgb(237, 240, 244);
        private static readonly Color CInputBorder = Color.FromArgb(207, 212, 220);

        private readonly InstallerHost host;
        private readonly float scale;
        private readonly Image logoImage;
        private readonly string termsText;
        private readonly string displayVersion;
        private readonly string perUserPath;
        private readonly string allUsersPath;

        private IntPtr fBrand;
        private IntPtr fBrandSub;
        private IntPtr fStep;
        private IntPtr fEyebrow;
        private IntPtr fH2;
        private IntPtr fLede;
        private IntPtr fBody;
        private IntPtr fSmall;
        private IntPtr fTiny;
        private IntPtr fHomeTitle;
        private IntPtr fHomeSub;
        private IntPtr fButton;
        private IntPtr fPercent;

        private readonly Timer toastTimer;
        private readonly Timer finishTimer;
        private readonly Timer caretTimer;
        private readonly List<Hotspot> hotspots = new List<Hotspot>();

        private int page = PAGE_WELCOME;
        private readonly bool[] visited = new bool[7];
        private bool licenseAgree;
        private bool perUser = true;
        private bool desktopShortcut = true;
        private bool startMenu = true;
        private bool associations = true;
        private bool optLaunch = true;
        private bool finishLaunch = true;
        private string editorLanguage = "system";
        private string installPath;
        private bool pathEdited;
        private bool pathEditing;
        private bool pathSelectAll;
        private bool caretVisible;
        private bool languageOpen;
        private int termsScroll;
        private int termsMaxScroll;
        private double progress;
        private string progressStage = "prepare";
        private bool nativeInstalling;
        private bool finishPending;
        private string toastText;
        private string hoverId;
        private bool disposed;

        internal NativeInstallerUi(InstallerHost host, float scale)
        {
            this.host = host;
            this.scale = scale > 0f ? scale : 1f;

            displayVersion = host.NativeDisplayVersion;
            perUserPath = host.NativePerUserPath;
            allUsersPath = host.NativeAllUsersPath;
            installPath = perUserPath;

            logoImage = LoadEmbeddedImage("se-logo.png");
            termsText = LoadTermsText();

            fBrand = MakeFont("Segoe UI", 19.5f, true);
            fBrandSub = MakeFont("Segoe UI", 7f, true);
            fStep = MakeFont("Microsoft YaHei UI", 11.5f, true);
            fEyebrow = MakeFont("Microsoft YaHei UI", 9.5f, true);
            fH2 = MakeFont("Microsoft YaHei UI", 27f, true);
            fLede = MakeFont("Microsoft YaHei UI", 12.5f, false);
            fBody = MakeFont("Microsoft YaHei UI", 11.5f, false);
            fSmall = MakeFont("Microsoft YaHei UI", 10f, false);
            fTiny = MakeFont("Microsoft YaHei UI", 9f, false);
            fHomeTitle = MakeFont("Segoe UI", 42f, true);
            fHomeSub = MakeFont("Segoe UI", 9f, true);
            fButton = MakeFont("Microsoft YaHei UI", 11.5f, true);
            fPercent = MakeFont("Segoe UI", 32f, true);

            toastTimer = new Timer();
            toastTimer.Interval = 2800;
            toastTimer.Tick += delegate
            {
                toastTimer.Stop();
                toastText = null;
                Invalidate();
            };

            finishTimer = new Timer();
            finishTimer.Interval = 560;
            finishTimer.Tick += delegate
            {
                finishTimer.Stop();
                if (disposed || !finishPending)
                {
                    return;
                }
                finishPending = false;
                SetPage(PAGE_FINISH);
            };

            caretTimer = new Timer();
            caretTimer.Interval = 530;
            caretTimer.Tick += delegate
            {
                if (disposed || !pathEditing)
                {
                    caretTimer.Stop();
                    caretVisible = false;
                    return;
                }
                caretVisible = !caretVisible;
                Invalidate();
            };

            visited[PAGE_WELCOME] = true;
            SetPage(PAGE_WELCOME);
            Program.Log("native UI constructed");
        }

        private IntPtr MakeFont(string face, float pixelSize, bool bold)
        {
            int height = -(int)Math.Round(pixelSize * scale);
            return NativeGdi.CreateFontW(height, 0, 0, 0, bold ? 700 : 400, 0, 0, 0, 1, 0, 0, 5, 0, face);
        }

        private static uint ColorRef(Color color)
        {
            return (uint)(color.R | (color.G << 8) | (color.B << 16));
        }

        private static Image LoadEmbeddedImage(string name)
        {
            using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            {
                if (stream == null)
                {
                    return null;
                }
                using (Image image = Image.FromStream(stream))
                {
                    return new Bitmap(image);
                }
            }
        }

        private static string LoadTermsText()
        {
            string html = Program.ReadResourceText("skyeditor-terms.html");
            if (string.IsNullOrEmpty(html))
            {
                return "SKYEditor 用户协议\r\n\r\n请阅读并同意 SKYEditor 用户协议后继续安装。";
            }
            Match match = Regex.Match(html,
                "<section[^>]*class=\"terms-body\"[^>]*data-lang-block=\"zh-cn\"[^>]*>([\\s\\S]*?)</section>",
                RegexOptions.IgnoreCase);
            string body = match.Success ? match.Groups[1].Value : html;
            body = Regex.Replace(body, "<(script|style)[\\s\\S]*?</\\1>", string.Empty, RegexOptions.IgnoreCase);
            body = Regex.Replace(body, "</(p|h1|h2|h3|h4|li|div)>", "\r\n\r\n", RegexOptions.IgnoreCase);
            body = Regex.Replace(body, "<br\\s*/?>", "\r\n", RegexOptions.IgnoreCase);
            body = Regex.Replace(body, "<[^>]+>", string.Empty);
            body = WebUtility.HtmlDecode(body);
            body = body.Replace("\r\n", "\n").Replace("\r", "\n");
            body = Regex.Replace(body, "[ \\t]+\n", "\n");
            body = Regex.Replace(body, "\n{3,}", "\n\n");
            return body.Trim().Replace("\n", "\r\n");
        }

        public void Dispose()
        {
            if (disposed)
            {
                return;
            }
            disposed = true;
            if (toastTimer != null) toastTimer.Dispose();
            if (finishTimer != null) finishTimer.Dispose();
            if (caretTimer != null) caretTimer.Dispose();
            if (logoImage != null) logoImage.Dispose();
            DisposeFont(fBrand);
            DisposeFont(fBrandSub);
            DisposeFont(fStep);
            DisposeFont(fEyebrow);
            DisposeFont(fH2);
            DisposeFont(fLede);
            DisposeFont(fBody);
            DisposeFont(fSmall);
            DisposeFont(fTiny);
            DisposeFont(fHomeTitle);
            DisposeFont(fHomeSub);
            DisposeFont(fButton);
            DisposeFont(fPercent);
        }

        private static void DisposeFont(IntPtr font)
        {
            if (font != IntPtr.Zero)
            {
                NativeGdi.DeleteObject(font);
            }
        }

        private int SelectedLanguageIndex()
        {
            for (int i = 0; i < LanguageCodes.Length; i++)
            {
                if (LanguageCodes[i] == editorLanguage)
                {
                    return i;
                }
            }
            return 0;
        }

        private string SelectedLanguageName()
        {
            int index = SelectedLanguageIndex();
            if (index < 0 || index >= LanguageNames.Length)
            {
                return LanguageNames[0];
            }
            return LanguageNames[index];
        }

        private void StopPathEditing()
        {
            if (!pathEditing)
            {
                return;
            }
            pathEditing = false;
            pathSelectAll = false;
            caretVisible = false;
            caretTimer.Stop();
            Invalidate();
        }

        private bool CanNavigate(int target)
        {
            if (target < 0 || target > PAGE_OPTIONS)
            {
                return false;
            }
            if (page > PAGE_OPTIONS || nativeInstalling || finishPending)
            {
                return false;
            }
            return visited[target] && target != page;
        }

        private void SetPage(int target)
        {
            if (target < 0 || target > PAGE_FINISH)
            {
                return;
            }
            page = target;
            visited[target] = true;
            languageOpen = false;
            if (page != PAGE_PATH)
            {
                pathEditing = false;
                pathSelectAll = false;
                caretTimer.Stop();
            }
            if (page == PAGE_LICENSE)
            {
                termsScroll = 0;
            }
            if (page == PAGE_FINISH)
            {
                progress = 100;
                finishLaunch = optLaunch;
            }
            Invalidate();
        }

        internal void UpdateProgressFromHost(double percent, string stage)
        {
            if (disposed)
            {
                return;
            }
            if (host.InvokeRequired)
            {
                try
                {
                    host.BeginInvoke(new Action<double, string>(UpdateProgressFromHost), percent, stage);
                }
                catch
                {
                    // window may be closing
                }
                return;
            }
            progressStage = stage ?? string.Empty;
            UpdateProgress(percent, progressStage);
        }

        private void UpdateProgress(double value, string stage)
        {
            if (value < 0) value = 0;
            if (value > 100) value = 100;
            progress = value;
            if (!string.IsNullOrEmpty(stage))
            {
                progressStage = stage;
            }
            Invalidate();
        }

        private int ActiveStageIndex()
        {
            if (progress >= 100)
            {
                return -1;
            }
            if (progressStage == "extract") return 0;
            if (progressStage == "shortcut") return 1;
            if (progressStage == "assoc") return 2;
            if (progressStage == "uninstall" || progressStage == "finishing") return 3;
            if (progressStage == "prepare") return -1;
            double[] doneAt = new double[] { 38, 58, 74, 90, 100 };
            for (int i = 0; i < doneAt.Length; i++)
            {
                if (progress < doneAt[i])
                {
                    return i;
                }
            }
            return -1;
        }

        private string StatusText()
        {
            if (progress >= 100 || progressStage == "done") return "安装完成";
            if (progressStage == "extract") return "正在解压文件…";
            if (progressStage == "shortcut") return "正在创建快捷方式…";
            if (progressStage == "assoc") return "正在注册文件关联…";
            if (progressStage == "uninstall") return "正在写入卸载信息…";
            if (progressStage == "finishing") return "正在完成安装…";
            if (progressStage == "prepare") return "正在准备安装…";
            if (progress >= 2 && progress < 38) return "正在解压文件…";
            if (progress >= 38 && progress < 58) return "正在创建快捷方式…";
            if (progress >= 58 && progress < 74) return "正在注册文件关联…";
            if (progress >= 74 && progress < 90) return "正在写入卸载信息…";
            if (progress >= 90) return "正在完成安装…";
            return "正在准备安装…";
        }

        private string LogText()
        {
            if (progress >= 100 || progressStage == "done") return "安装已完成：" + installPath;
            if (progressStage == "extract") return "正在写入 " + installPath;
            if (progressStage == "shortcut") return "正在创建桌面和开始菜单快捷方式…";
            if (progressStage == "assoc") return "正在注册 .sb3 等文件关联…";
            if (progressStage == "uninstall" || progressStage == "finishing") return "正在写入卸载信息和语言配置…";
            return "目标目录：" + installPath;
        }

        private void ShowToast(string message)
        {
            toastText = message;
            toastTimer.Stop();
            toastTimer.Start();
            Invalidate();
        }

        private void StartInstall()
        {
            if (nativeInstalling || finishPending)
            {
                return;
            }
            if (!licenseAgree)
            {
                MessageBox.Show(host, "安装前需要先阅读并同意《SKYEditor 用户协议》。", "尚未同意用户协议",
                    MessageBoxButtons.OK, MessageBoxIcon.Information);
                SetPage(PAGE_LICENSE);
                return;
            }
            string targetPath = (installPath ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(targetPath))
            {
                targetPath = perUserPath;
            }
            Dictionary<string, object> ensured = host.NativeEnsureDirectory(targetPath);
            if (!GetDictBool(ensured, "ok", false))
            {
                string message = GetDictString(ensured, "error", "无法创建安装目录");
                MessageBox.Show(host, message, "SKYEditor 安装程序", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            if (GetDictBool(ensured, "created", false))
            {
                ShowToast("已创建安装目录：" + targetPath);
            }
            string normalized = GetDictString(ensured, "path", targetPath);
            installPath = normalized;
            finishLaunch = optLaunch;

            nativeInstalling = true;
            progress = 0;
            progressStage = "prepare";
            SetPage(PAGE_PROGRESS);
            UpdateProgress(0, "prepare");

            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["targetPath"] = normalized;
            payload["perUser"] = perUser;
            payload["desktopShortcut"] = desktopShortcut;
            payload["startMenu"] = startMenu;
            payload["associations"] = associations;
            payload["launch"] = optLaunch;
            payload["editorLanguage"] = editorLanguage;
            payload["installerLocale"] = "zh-CN";

            host.NativeInstall(payload, OnInstallCompleted);
        }

        private void OnInstallCompleted(Dictionary<string, object> result, string error)
        {
            if (disposed)
            {
                return;
            }
            nativeInstalling = false;
            string failure = error;
            if (string.IsNullOrEmpty(failure) && result != null)
            {
                if (!GetDictBool(result, "ok", false))
                {
                    failure = GetDictString(result, "error", "安装失败");
                }
            }
            if (!string.IsNullOrEmpty(failure) || result == null)
            {
                progressStage = "prepare";
                progress = 0;
                SetPage(PAGE_OPTIONS);
                MessageBox.Show(host, failure ?? "安装失败", "SKYEditor 安装程序",
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            string targetDir = GetDictString(result, "targetDir", installPath);
            installPath = targetDir;
            progressStage = "done";
            UpdateProgress(100, "done");
            finishPending = true;
            finishTimer.Stop();
            finishTimer.Start();
        }

        private static string GetDictString(Dictionary<string, object> dict, string key, string fallback)
        {
            if (dict == null || !dict.ContainsKey(key) || dict[key] == null)
            {
                return fallback;
            }
            return Convert.ToString(dict[key]);
        }

        private static bool GetDictBool(Dictionary<string, object> dict, string key, bool fallback)
        {
            if (dict == null || !dict.ContainsKey(key) || dict[key] == null)
            {
                return fallback;
            }
            try { return Convert.ToBoolean(dict[key]); }
            catch { return fallback; }
        }

        private void HandleCloseClick()
        {
            if (nativeInstalling || page == PAGE_PROGRESS)
            {
                ShowToast("安装正在进行中，请稍候");
                return;
            }
            if (page == PAGE_WELCOME || page == PAGE_FINISH)
            {
                host.Close();
                return;
            }
            DialogResult result = MessageBox.Show(host,
                "安装尚未完成，退出后不会保留当前进度。",
                "退出安装？",
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Question);
            if (result == DialogResult.Yes)
            {
                host.Close();
            }
        }

        private void HandlePrimaryClick()
        {
            if (page == PAGE_WELCOME)
            {
                SetPage(PAGE_LICENSE);
                return;
            }
            if (page == PAGE_LICENSE)
            {
                if (licenseAgree)
                {
                    SetPage(PAGE_PATH);
                }
                return;
            }
            if (page == PAGE_PATH)
            {
                string target = (installPath ?? string.Empty).Trim();
                if (string.IsNullOrEmpty(target))
                {
                    target = perUser ? perUserPath : allUsersPath;
                    installPath = target;
                }
                SetPage(PAGE_LANGUAGE);
                return;
            }
            if (page == PAGE_LANGUAGE)
            {
                SetPage(PAGE_OPTIONS);
                return;
            }
            if (page == PAGE_OPTIONS)
            {
                StartInstall();
            }
        }

        private void HandleBackClick()
        {
            if (page == PAGE_LICENSE) SetPage(PAGE_WELCOME);
            else if (page == PAGE_PATH) SetPage(PAGE_LICENSE);
            else if (page == PAGE_LANGUAGE) SetPage(PAGE_PATH);
            else if (page == PAGE_OPTIONS) SetPage(PAGE_LANGUAGE);
        }

        private void Invalidate()
        {
            if (!disposed && host != null && !host.IsDisposed)
            {
                host.Invalidate();
            }
        }

        internal void HandleMouseMove(Point location)
        {
            string hit = FindHotspot(ToLogical(location));
            if (hit != hoverId)
            {
                hoverId = hit;
                host.Cursor = hit != null ? Cursors.Hand : Cursors.Default;
                Invalidate();
            }
        }

        internal void HandleMouseLeave()
        {
            if (hoverId != null)
            {
                hoverId = null;
                host.Cursor = Cursors.Default;
                Invalidate();
            }
        }

        internal void HandleMouseDown(MouseEventArgs e)
        {
            host.Activate();
            host.Focus();
            if (e.Button != MouseButtons.Left)
            {
                return;
            }
            PointF logical = ToLogical(e.Location);
            string hit = FindHotspot(logical);
            if (hit == null)
            {
                bool needPaint = false;
                if (languageOpen)
                {
                    languageOpen = false;
                    needPaint = true;
                }
                if (pathEditing)
                {
                    pathEditing = false;
                    pathSelectAll = false;
                    caretTimer.Stop();
                    needPaint = true;
                }
                if (needPaint)
                {
                    Invalidate();
                }
                if (logical.Y < 60f)
                {
                    host.BeginWindowDrag();
                }
                return;
            }
            ExecuteHotspot(hit);
        }

        internal void HandleMouseWheel(MouseEventArgs e)
        {
            if (page == PAGE_LICENSE && termsMaxScroll > 0)
            {
                int delta = e.Delta / 120;
                if (delta == 0)
                {
                    delta = e.Delta > 0 ? 1 : -1;
                }
                termsScroll -= delta * 48;
                if (termsScroll < 0) termsScroll = 0;
                if (termsScroll > termsMaxScroll) termsScroll = termsMaxScroll;
                Invalidate();
            }
        }

        internal void HandleKeyPress(KeyPressEventArgs e)
        {
            if (page != PAGE_PATH || !pathEditing)
            {
                return;
            }
            if (char.IsControl(e.KeyChar))
            {
                return;
            }
            if (pathSelectAll)
            {
                installPath = string.Empty;
                pathSelectAll = false;
            }
            installPath = (installPath ?? string.Empty) + e.KeyChar;
            pathEdited = true;
            caretVisible = true;
            caretTimer.Stop();
            caretTimer.Start();
            e.Handled = true;
            Invalidate();
        }

        internal void HandleKeyDown(KeyEventArgs e)
        {
            if (page == PAGE_PATH && pathEditing)
            {
                if (e.KeyCode == Keys.Back)
                {
                    if (pathSelectAll)
                    {
                        installPath = string.Empty;
                        pathSelectAll = false;
                    }
                    else if (!string.IsNullOrEmpty(installPath))
                    {
                        installPath = installPath.Substring(0, installPath.Length - 1);
                    }
                    pathEdited = true;
                    Invalidate();
                    e.Handled = true;
                    return;
                }
                if (e.KeyCode == Keys.Delete && pathSelectAll)
                {
                    installPath = string.Empty;
                    pathSelectAll = false;
                    pathEdited = true;
                    Invalidate();
                    e.Handled = true;
                    return;
                }
                if (e.KeyCode == Keys.A && e.Control)
                {
                    pathSelectAll = true;
                    pathEditing = true;
                    Invalidate();
                    e.Handled = true;
                    return;
                }
                if (e.KeyCode == Keys.V && e.Control)
                {
                    string clip = string.Empty;
                    try { clip = Clipboard.GetText(); } catch { clip = string.Empty; }
                    clip = (clip ?? string.Empty).Replace("\r", string.Empty).Replace("\n", string.Empty).Trim();
                    if (clip.Length > 0)
                    {
                        if (pathSelectAll)
                        {
                            installPath = string.Empty;
                            pathSelectAll = false;
                        }
                        installPath = (installPath ?? string.Empty) + clip;
                        pathEdited = true;
                        Invalidate();
                    }
                    e.Handled = true;
                    return;
                }
                if (e.KeyCode == Keys.Enter)
                {
                    StopPathEditing();
                    HandlePrimaryClick();
                    e.Handled = true;
                    return;
                }
                if (e.KeyCode == Keys.Escape)
                {
                    StopPathEditing();
                    e.Handled = true;
                    return;
                }
            }

            if (e.KeyCode == Keys.Escape)
            {
                if (languageOpen)
                {
                    languageOpen = false;
                    Invalidate();
                    return;
                }
                if (page == PAGE_OPTIONS || page == PAGE_LANGUAGE || page == PAGE_PATH || page == PAGE_LICENSE)
                {
                    HandleBackClick();
                }
            }
            else if (e.KeyCode == Keys.Enter)
            {
                if (languageOpen)
                {
                    languageOpen = false;
                    Invalidate();
                    return;
                }
                if (page != PAGE_PROGRESS && page != PAGE_FINISH && page != PAGE_OPTIONS)
                {
                    HandlePrimaryClick();
                }
            }
        }

        private PointF ToLogical(Point point)
        {
            return new PointF(point.X / scale, point.Y / scale);
        }

        private string FindHotspot(PointF logical)
        {
            for (int i = hotspots.Count - 1; i >= 0; i--)
            {
                Hotspot spot = hotspots[i];
                if (spot.Rect.Contains(logical))
                {
                    return spot.Id;
                }
            }
            return null;
        }

        private void ExecuteHotspot(string id)
        {
            if (id != "languageField" && !id.StartsWith("lang:", StringComparison.Ordinal) && id != "languageListBg")
            {
                languageOpen = false;
            }
            if (id != "pathField" && id != "primary")
            {
                if (pathEditing && id != "pathBrowse")
                {
                    pathEditing = false;
                    pathSelectAll = false;
                    caretTimer.Stop();
                }
            }

            if (id == "win:min")
            {
                host.WindowState = FormWindowState.Minimized;
                return;
            }
            if (id == "win:close")
            {
                HandleCloseClick();
                return;
            }
            if (id.StartsWith("nav:", StringComparison.Ordinal))
            {
                int target;
                if (int.TryParse(id.Substring(4), out target) && CanNavigate(target))
                {
                    SetPage(target);
                }
                return;
            }
            if (id == "primary")
            {
                if (pathEditing)
                {
                    StopPathEditing();
                }
                HandlePrimaryClick();
                return;
            }
            if (id == "welcomeCancel")
            {
                host.Close();
                return;
            }
            if (id == "back")
            {
                HandleBackClick();
                return;
            }
            if (id == "licenseAgree")
            {
                licenseAgree = !licenseAgree;
                Invalidate();
                return;
            }
            if (id == "pathField")
            {
                pathEditing = true;
                pathSelectAll = true;
                caretVisible = true;
                caretTimer.Stop();
                caretTimer.Start();
                Invalidate();
                return;
            }
            if (id == "pathBrowse")
            {
                string chosen = host.NativeChooseDirectory(installPath);
                if (!string.IsNullOrEmpty(chosen))
                {
                    installPath = chosen;
                    pathEdited = true;
                    pathSelectAll = false;
                    Invalidate();
                }
                return;
            }
            if (id == "pathPerUser")
            {
                perUser = !perUser;
                string current = (installPath ?? string.Empty).Trim();
                if (string.IsNullOrEmpty(current)
                    || string.Equals(current, perUserPath, StringComparison.OrdinalIgnoreCase)
                    || string.Equals(current, allUsersPath, StringComparison.OrdinalIgnoreCase))
                {
                    installPath = perUser ? perUserPath : allUsersPath;
                    pathEdited = false;
                }
                Invalidate();
                return;
            }
            if (id == "languageField")
            {
                languageOpen = !languageOpen;
                Invalidate();
                return;
            }
            if (id == "languageListBg")
            {
                return;
            }
            if (id.StartsWith("lang:", StringComparison.Ordinal))
            {
                int index;
                if (int.TryParse(id.Substring(5), out index) && index >= 0 && index < LanguageCodes.Length)
                {
                    editorLanguage = LanguageCodes[index];
                }
                languageOpen = false;
                Invalidate();
                return;
            }
            if (id == "optDesktop")
            {
                desktopShortcut = !desktopShortcut;
                Invalidate();
                return;
            }
            if (id == "optStartMenu")
            {
                startMenu = !startMenu;
                Invalidate();
                return;
            }
            if (id == "optAssoc")
            {
                associations = !associations;
                Invalidate();
                return;
            }
            if (id == "optLaunch")
            {
                optLaunch = !optLaunch;
                finishLaunch = optLaunch;
                Invalidate();
                return;
            }
            if (id == "finishLaunch")
            {
                finishLaunch = !finishLaunch;
                Invalidate();
                return;
            }
            if (id == "finishDone")
            {
                host.NativeFinish(finishLaunch);
                return;
            }
            if (id == "finishFolder")
            {
                host.NativeOpenFolder(installPath);
                return;
            }
        }

        internal void Paint(Graphics g)
        {
            g.SmoothingMode = SmoothingMode.HighQuality;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.Clear(Color.White);
            g.ScaleTransform(scale, scale);

            hotspots.Clear();
            DrawHeader(g);
            if (page == PAGE_WELCOME) DrawWelcome(g);
            else if (page == PAGE_LICENSE) DrawLicense(g);
            else if (page == PAGE_PATH) DrawPath(g);
            else if (page == PAGE_LANGUAGE) DrawLanguage(g);
            else if (page == PAGE_OPTIONS) DrawOptions(g);
            else if (page == PAGE_PROGRESS) DrawProgress(g);
            else if (page == PAGE_FINISH) DrawFinish(g);
            DrawToast(g);
        }

        // ---------------- Header ----------------

        private RectangleF[] ComputeNavRects(Graphics g)
        {
            float[] widths = new float[StepLabels.Length];
            float total = 0f;
            for (int i = 0; i < StepLabels.Length; i++)
            {
                widths[i] = Measure(g, StepLabels[i], fStep).Width + 25f;
                total += widths[i];
            }
            total += 2f * (StepLabels.Length - 1);
            float areaLeft = 198f;
            float areaRight = 696f;
            float x = areaLeft + Math.Max(0f, (areaRight - areaLeft - total) / 2f);
            RectangleF[] rects = new RectangleF[StepLabels.Length];
            for (int i = 0; i < StepLabels.Length; i++)
            {
                rects[i] = new RectangleF(x, 16f, widths[i], 32f);
                x += widths[i] + 2f;
            }
            return rects;
        }

        private void DrawHeader(Graphics g)
        {
            RectangleF markBox = new RectangleF(20f, 15f, 34f, 34f);
            FillRound(g, Brushes.White, markBox, 9f);
            using (Pen border = new Pen(Color.FromArgb(154, 162, 172), 1.2f))
            {
                DrawRound(g, border, markBox, 9f);
            }
            if (logoImage != null)
            {
                g.DrawImage(logoImage, new RectangleF(22.5f, 17.5f, 29f, 29f));
            }
            DrawStr(g, "SKYEditor", fBrand, CText, 64f, 17f, 120f, 30f, StringAlignment.Near, StringAlignment.Center, false, false);
            float brandWidth = Measure(g, "SKYEditor", fBrand).Width;
            DrawStr(g, "INSTALLER", fBrandSub, CFaint, 64f + brandWidth + 4f, 29f, 60f, 12f, StringAlignment.Near, StringAlignment.Center, false, false);

            RectangleF[] navRects = ComputeNavRects(g);
            for (int i = 0; i < navRects.Length; i++)
            {
                bool active = i == page;
                bool done = i < page;
                bool navigable = i <= PAGE_OPTIONS && visited[i] && page <= PAGE_OPTIONS && !nativeInstalling && !finishPending;
                if (active)
                {
                    using (SolidBrush b = new SolidBrush(CAccentSoft))
                    {
                        FillRound(g, b, navRects[i], 8f);
                    }
                }
                float dotX = navRects[i].X + 8f;
                float dotY = navRects[i].Y + navRects[i].Height / 2f - 2.5f;
                Color dotColor = active ? CAccent : (done ? Color.FromArgb(196, 201, 209) : Color.FromArgb(201, 205, 212));
                using (SolidBrush db = new SolidBrush(dotColor))
                {
                    g.FillEllipse(db, dotX, dotY, 5f, 5f);
                }
                Color txt = active ? CAccentStrong : (done ? Color.FromArgb(112, 119, 130) : Color.FromArgb(146, 152, 162));
                DrawStr(g, StepLabels[i], fStep, txt, navRects[i].X + 19f, navRects[i].Y, navRects[i].Width - 19f, navRects[i].Height,
                    StringAlignment.Near, StringAlignment.Center, false, false);
                if (navigable)
                {
                    hotspots.Add(new Hotspot("nav:" + i, navRects[i]));
                }
            }

            RectangleF minRect = new RectangleF(704f, 16f, 30f, 28f);
            RectangleF closeRect = new RectangleF(738f, 16f, 30f, 28f);
            if (hoverId == "win:min")
            {
                using (SolidBrush b = new SolidBrush(Color.FromArgb(243, 244, 246))) FillRound(g, b, minRect, 8f);
            }
            if (hoverId == "win:close")
            {
                using (SolidBrush b = new SolidBrush(Color.FromArgb(253, 238, 238))) FillRound(g, b, closeRect, 8f);
            }
            using (Pen p = new Pen(hoverId == "win:min" ? Color.FromArgb(60, 66, 76) : Color.FromArgb(92, 99, 110), 1.6f))
            {
                p.StartCap = LineCap.Round;
                p.EndCap = LineCap.Round;
                g.DrawLine(p, minRect.X + 10f, minRect.Y + 14f, minRect.X + 20f, minRect.Y + 14f);
            }
            using (Pen p = new Pen(hoverId == "win:close" ? CDanger : Color.FromArgb(92, 99, 110), 1.6f))
            {
                p.StartCap = LineCap.Round;
                p.EndCap = LineCap.Round;
                g.DrawLine(p, closeRect.X + 10f, closeRect.Y + 10f, closeRect.X + 20f, closeRect.Y + 20f);
                g.DrawLine(p, closeRect.X + 20f, closeRect.Y + 10f, closeRect.X + 10f, closeRect.Y + 20f);
            }
            hotspots.Add(new Hotspot("win:min", minRect));
            hotspots.Add(new Hotspot("win:close", closeRect));
        }

        // ---------------- Pages ----------------

        private void DrawWelcome(Graphics g)
        {
            float cx = 390f;
            RectangleF logoBox = new RectangleF(cx - 48f, 126f, 96f, 96f);
            using (SolidBrush b = new SolidBrush(Color.FromArgb(244, 246, 248)))
            {
                FillRound(g, b, logoBox, 22f);
            }
            if (logoImage != null)
            {
                g.DrawImage(logoImage, new RectangleF(cx - 38f, 136f, 76f, 76f));
            }
            DrawStr(g, "SKYEditor", fHomeTitle, CText, 0f, 236f, 780f, 50f, StringAlignment.Center, StringAlignment.Center, false, false);
            DrawStr(g, "DESKTOP INSTALLER", fHomeSub, Color.FromArgb(161, 167, 177), 0f, 286f, 780f, 14f, StringAlignment.Center, StringAlignment.Center, false, false);
            DrawStr(g, displayVersion, fSmall, Color.FromArgb(154, 160, 170), 0f, 306f, 780f, 16f, StringAlignment.Center, StringAlignment.Center, false, false);

            RectangleF primary = new RectangleF(cx - 100f, 348f, 200f, 40f);
            DrawButton(g, primary, "安装", true, true, hoverId == "primary");
            hotspots.Add(new Hotspot("primary", primary));

            RectangleF cancel = new RectangleF(cx - 32f, 398f, 64f, 22f);
            DrawStr(g, "取消", fTiny, hoverId == "welcomeCancel" ? CMuted : CFaint, cancel.X, cancel.Y, cancel.Width, cancel.Height, StringAlignment.Center, StringAlignment.Center, false, false);
            SizeF cs = Measure(g, "取消", fTiny);
            float uy = cancel.Y + cancel.Height / 2f + 7f;
            using (Pen up = new Pen(Color.FromArgb(201, 206, 214), 1f))
            {
                g.DrawLine(up, cx - cs.Width / 2f + 2f, uy, cx + cs.Width / 2f - 2f, uy);
            }
            hotspots.Add(new Hotspot("welcomeCancel", cancel));
        }

        private void DrawPageHead(Graphics g, string eyebrow, string title, string lede)
        {
            using (SolidBrush db = new SolidBrush(CAccent))
            {
                g.FillEllipse(db, 80f, 76f, 5f, 5f);
            }
            DrawStr(g, eyebrow, fEyebrow, Color.FromArgb(154, 160, 170), 92f, 71f, 400f, 14f, StringAlignment.Near, StringAlignment.Center, false, false);
            DrawStr(g, title, fH2, CText, 80f, 79f, 620f, 48f, StringAlignment.Near, StringAlignment.Center, false, false);
            if (!string.IsNullOrEmpty(lede))
            {
                DrawStr(g, lede, fLede, CLede, 80f, 123f, 620f, 22f, StringAlignment.Near, StringAlignment.Center, false, true);
            }
        }

        private void DrawActions(Graphics g, bool primaryEnabled)
        {
            RectangleF back = new RectangleF(80f, 462f, 64f, 38f);
            DrawButton(g, back, "上一步", false, true, hoverId == "back");
            hotspots.Add(new Hotspot("back", back));

            RectangleF next = new RectangleF(500f, 462f, 200f, 38f);
            string label = page == PAGE_OPTIONS ? "安装" : "继续";
            DrawButton(g, next, label, true, primaryEnabled, hoverId == "primary" && primaryEnabled);
            hotspots.Add(new Hotspot("primary", next));
        }

        private void DrawLicense(Graphics g)
        {
            DrawPageHead(g, "用户协议", "阅读并同意条款", "安装前，请阅读并同意 SKYEditor 用户协议。协议会以当前安装器语言显示。");
            DrawStr(g, "SKYEditor 用户协议", fEyebrow, Color.FromArgb(85, 92, 102), 80f, 150f, 300f, 14f, StringAlignment.Near, StringAlignment.Center, false, false);

            RectangleF frame = new RectangleF(80f, 170f, 620f, 168f);
            FillRound(g, Brushes.White, frame, 10f);
            using (Pen p = new Pen(CBorder, 1f))
            {
                DrawRound(g, p, frame, 10f);
            }
            DrawTerms(g);

            RectangleF checkRow = new RectangleF(80f, 344f, 620f, 42f);
            DrawCheck(g, new RectangleF(80f, 351f, 16f, 16f), licenseAgree);
            DrawStr(g, "我已阅读并同意《SKYEditor 用户协议》", fButton, Color.FromArgb(63, 70, 80), 106f, 345f, 560f, 20f, StringAlignment.Near, StringAlignment.Center, false, false);
            DrawStr(g, "未满 18 岁，请由父母或监护人代为阅读并同意。", fSmall, Color.FromArgb(139, 145, 155), 106f, 363f, 560f, 16f, StringAlignment.Near, StringAlignment.Center, false, false);
            hotspots.Add(new Hotspot("licenseAgree", checkRow));

            DrawActions(g, licenseAgree);
        }

        private void DrawTerms(Graphics g)
        {
            const float innerX = 98f;
            const float innerY = 178f;
            const float innerW = 584f;
            const float viewH = 152f;
            int widthPx = Math.Max(1, (int)Math.Round(innerW * scale));

            GraphicsState state = g.Save();
            g.ResetTransform();
            IntPtr hdc = g.GetHdc();
            IntPtr oldFont = NativeGdi.SelectObject(hdc, fBody);
            NativeGdi.SetBkMode(hdc, 1);

            NativeGdi.RECT calc = new NativeGdi.RECT();
            calc.Left = 0;
            calc.Top = 0;
            calc.Right = widthPx;
            calc.Bottom = 0;
            int heightPx = NativeGdi.DrawTextExW(hdc, termsText, termsText.Length, ref calc,
                NativeGdi.DT_CALCRECT | NativeGdi.DT_WORDBREAK | NativeGdi.DT_EDITCONTROL | NativeGdi.DT_NOPREFIX, IntPtr.Zero);
            int contentLogical = (int)Math.Ceiling(heightPx / scale);
            int viewLogical = (int)Math.Round(viewH);
            int maxScroll = Math.Max(0, contentLogical - viewLogical);
            termsMaxScroll = maxScroll;
            if (termsScroll > maxScroll) termsScroll = maxScroll;
            if (termsScroll < 0) termsScroll = 0;

            int saved = NativeGdi.SaveDC(hdc);
            NativeGdi.IntersectClipRect(hdc,
                (int)Math.Floor(80f * scale),
                (int)Math.Floor(170f * scale),
                (int)Math.Ceiling(700f * scale),
                (int)Math.Ceiling(338f * scale));
            NativeGdi.SetTextColor(hdc, ColorRef(Color.FromArgb(48, 53, 61)));
            NativeGdi.RECT rc = new NativeGdi.RECT();
            rc.Left = (int)Math.Round(innerX * scale);
            rc.Top = (int)Math.Round((innerY - termsScroll) * scale);
            rc.Right = (int)Math.Round((innerX + innerW) * scale);
            rc.Bottom = (int)Math.Round((innerY - termsScroll + contentLogical + 32) * scale);
            NativeGdi.DrawTextExW(hdc, termsText, termsText.Length, ref rc,
                NativeGdi.DT_WORDBREAK | NativeGdi.DT_EDITCONTROL | NativeGdi.DT_NOPREFIX, IntPtr.Zero);
            NativeGdi.RestoreDC(hdc, saved);
            NativeGdi.SelectObject(hdc, oldFont);
            g.ReleaseHdc(hdc);
            g.Restore(state);

            if (maxScroll > 0)
            {
                RectangleF track = new RectangleF(691f, 178f, 4f, viewH);
                using (SolidBrush tb = new SolidBrush(Color.FromArgb(241, 243, 245)))
                {
                    FillRound(g, tb, track, 2f);
                }
                float thumbH = Math.Max(24f, viewH * viewH / Math.Max(1, contentLogical));
                float ratio = maxScroll > 0 ? (float)termsScroll / maxScroll : 0f;
                float thumbY = 178f + (viewH - thumbH) * ratio;
                RectangleF thumb = new RectangleF(691f, thumbY, 4f, thumbH);
                using (SolidBrush th = new SolidBrush(Color.FromArgb(201, 206, 214)))
                {
                    FillRound(g, th, thumb, 2f);
                }
            }
        }

        private void DrawPath(Graphics g)
        {
            DrawPageHead(g, "安装位置", "选择安装位置", "默认安装到当前用户目录，不触发 UAC。你也可以换成其他位置。");
            DrawStr(g, "安装目录", fSmall, Color.FromArgb(74, 81, 91), 80f, 156f, 200f, 16f, StringAlignment.Near, StringAlignment.Center, false, false);

            RectangleF field = new RectangleF(80f, 176f, 620f, 36f);
            FillRound(g, Brushes.White, field, 8f);
            using (Pen p = new Pen(pathEditing ? CAccent : CInputBorder, pathEditing ? 1.4f : 1f))
            {
                DrawRound(g, p, field, 8f);
            }
            DrawFolderIcon(g, 93f, 185f, 16f, Color.FromArgb(139, 145, 155));

            if (pathSelectAll && pathEditing)
            {
                RectangleF sel = new RectangleF(113f, 185f, 500f, 19f);
                FillRound(g, new SolidBrush(CAccentSoft), sel, 3f);
            }
            DrawStr(g, installPath, fBody, CText, 114f, 176f, 500f, 36f, StringAlignment.Near, StringAlignment.Center, false, true);
            if (pathEditing && caretVisible && !pathSelectAll)
            {
                SizeF tw = Measure(g, installPath, fBody);
                float caretX = 114f + Math.Min(498f, tw.Width) + 1f;
                using (Pen cp = new Pen(CText, 1.2f))
                {
                    g.DrawLine(cp, caretX, 187f, caretX, 201f);
                }
            }
            hotspots.Add(new Hotspot("pathField", new RectangleF(96f, 177f, 520f, 34f)));

            RectangleF browse = new RectangleF(624f, 180f, 68f, 28f);
            using (SolidBrush bb = new SolidBrush(hoverId == "pathBrowse" ? Color.FromArgb(247, 248, 250) : Color.White))
            {
                FillRound(g, bb, browse, 6f);
            }
            using (Pen p = new Pen(CInputBorder, 1f))
            {
                DrawRound(g, p, browse, 6f);
            }
            DrawStr(g, "浏览", fTiny, Color.FromArgb(74, 81, 91), browse.X, browse.Y, browse.Width, browse.Height, StringAlignment.Center, StringAlignment.Center, false, false);
            hotspots.Add(new Hotspot("pathBrowse", browse));

            string hint = perUser ? "当前用户安装，不需要管理员权限" : "为所有用户安装，可能需要管理员权限";
            DrawStr(g, hint, fSmall, Color.FromArgb(139, 145, 155), 80f, 218f, 500f, 16f, StringAlignment.Near, StringAlignment.Center, false, false);

            RectangleF checkRow = new RectangleF(80f, 238f, 620f, 44f);
            DrawCheck(g, new RectangleF(80f, 246f, 16f, 16f), perUser);
            DrawStr(g, "为当前用户安装", fButton, Color.FromArgb(63, 70, 80), 106f, 239f, 560f, 20f, StringAlignment.Near, StringAlignment.Center, false, false);
            DrawStr(g, "只写入当前账户的 AppData，卸载时也只影响当前用户。", fSmall, Color.FromArgb(139, 145, 155), 106f, 257f, 560f, 16f, StringAlignment.Near, StringAlignment.Center, false, false);
            hotspots.Add(new Hotspot("pathPerUser", checkRow));

            DrawActions(g, !string.IsNullOrEmpty((installPath ?? string.Empty).Trim()));
        }

        private void DrawLanguage(Graphics g)
        {
            DrawPageHead(g, "编辑器语言", "选择编辑器的默认语言", "安装完成后，SKYEditor 会使用这个语言。之后也可以在编辑器设置中更改。");

            RectangleF card = new RectangleF(80f, 160f, 620f, 148f);
            using (SolidBrush cb = new SolidBrush(CCard))
            {
                FillRound(g, cb, card, 12f);
            }

            RectangleF iconBox = new RectangleF(98f, 176f, 32f, 32f);
            FillRound(g, Brushes.White, iconBox, 8f);
            using (Pen p = new Pen(CBorder, 1f))
            {
                DrawRound(g, p, iconBox, 8f);
            }
            DrawGlobeIcon(g, 107f, 185f, 14f, CMuted);

            DrawStr(g, "SKYEditor 默认语言", fButton, CText, 140f, 172f, 320f, 20f, StringAlignment.Near, StringAlignment.Center, false, false);
            DrawStr(g, "安装完成后，编辑器会使用这个语言。", fSmall, Color.FromArgb(139, 145, 155), 140f, 190f, 420f, 16f, StringAlignment.Near, StringAlignment.Center, false, false);

            DrawStr(g, "默认语言", fSmall, Color.FromArgb(74, 81, 91), 98f, 222f, 200f, 16f, StringAlignment.Near, StringAlignment.Center, false, false);

            RectangleF selectField = new RectangleF(98f, 240f, 584f, 34f);
            FillRound(g, Brushes.White, selectField, 8f);
            using (Pen p = new Pen(languageOpen ? CAccent : CInputBorder, languageOpen ? 1.4f : 1f))
            {
                DrawRound(g, p, selectField, 8f);
            }
            DrawStr(g, SelectedLanguageName(), fBody, CText, 112f, 240f, 520f, 34f, StringAlignment.Near, StringAlignment.Center, false, true);
            DrawChevron(g, 662f, 253f, Color.FromArgb(139, 145, 155));
            hotspots.Add(new Hotspot("languageField", selectField));

            string hint;
            if (editorLanguage == "system")
            {
                hint = "跟随系统语言；找不到对应语言时使用简体中文。";
            }
            else
            {
                hint = "编辑器将以 " + SelectedLanguageName() + " 显示。";
            }
            DrawStr(g, hint, fSmall, Color.FromArgb(139, 145, 155), 98f, 282f, 560f, 16f, StringAlignment.Near, StringAlignment.Center, false, false);

            DrawActions(g, true);

            if (languageOpen)
            {
                DrawLanguageList(g);
            }
        }

        private void DrawLanguageList(Graphics g)
        {
            const float panelX = 98f;
            const float panelY = 274f;
            const float panelW = 584f;
            const float itemH = 22f;
            float panelH = LanguageNames.Length * itemH;
            RectangleF panel = new RectangleF(panelX, panelY, panelW, panelH);
            using (SolidBrush pb = new SolidBrush(Color.White))
            {
                FillRound(g, pb, panel, 8f);
            }
            using (Pen p = new Pen(CBorderStrong, 1f))
            {
                DrawRound(g, p, panel, 8f);
            }
            hotspots.Add(new Hotspot("languageListBg", panel));

            int selected = SelectedLanguageIndex();
            for (int i = 0; i < LanguageNames.Length; i++)
            {
                RectangleF row = new RectangleF(panelX + 3f, panelY + i * itemH + 1f, panelW - 6f, itemH);
                bool isSelected = i == selected;
                bool isHover = hoverId == "lang:" + i;
                if (isSelected || isHover)
                {
                    using (SolidBrush rb = new SolidBrush(isSelected ? CAccentSoft : CCard))
                    {
                        FillRound(g, rb, row, 5f);
                    }
                }
                DrawStr(g, LanguageNames[i], isSelected ? fButton : fBody, isSelected ? CAccentStrong : CText,
                    row.X + 10f, row.Y, row.Width - 20f, row.Height, StringAlignment.Near, StringAlignment.Center, false, true);
                hotspots.Add(new Hotspot("lang:" + i, row));
            }
        }

        private void DrawOptions(Graphics g)
        {
            DrawPageHead(g, "安装选项", "安装选项", "选择安装完成后要创建的内容，安装后也可以重新设置。");
            DrawOptionCard(g, new RectangleF(80f, 166f, 305.5f, 64f), "optDesktop", "桌面快捷方式", "在桌面放一个 SKYEditor 图标。", desktopShortcut, 0);
            DrawOptionCard(g, new RectangleF(394.5f, 166f, 305.5f, 64f), "optStartMenu", "开始菜单快捷方式", "在开始菜单中创建 SKYEditor 文件夹。", startMenu, 1);
            DrawOptionCard(g, new RectangleF(80f, 239f, 305.5f, 64f), "optAssoc", "关联 .sb3 .star .rj .rj2 .ocb 文件", "双击这些文件时使用 SKYEditor 打开。", associations, 2);
            DrawOptionCard(g, new RectangleF(394.5f, 239f, 305.5f, 64f), "optLaunch", "安装完成后启动", "安装完成后自动打开 SKYEditor。", optLaunch, 3);

            string lead = "将安装 ";
            string strong = "SKYEditor " + displayVersion;
            float lw = Measure(g, lead, fSmall).Width;
            DrawStr(g, lead, fSmall, Color.FromArgb(139, 145, 155), 80f, 314f, 100f, 18f, StringAlignment.Near, StringAlignment.Center, false, false);
            DrawStr(g, strong, fSmall, Color.FromArgb(74, 81, 91), 80f + lw, 314f, 380f, 18f, StringAlignment.Near, StringAlignment.Center, false, false);
            DrawStr(g, "编辑器 + 运行时 + 插件", fSmall, Color.FromArgb(139, 145, 155), 420f, 314f, 280f, 18f, StringAlignment.Far, StringAlignment.Center, false, false);

            DrawActions(g, true);
        }

        private void DrawOptionCard(Graphics g, RectangleF rect, string id, string title, string desc, bool on, int iconKind)
        {
            using (SolidBrush cb = new SolidBrush(CCard))
            {
                FillRound(g, cb, rect, 12f);
            }
            RectangleF iconBox = new RectangleF(rect.X + 14f, rect.Y + 16f, 32f, 32f);
            FillRound(g, Brushes.White, iconBox, 8f);
            using (Pen p = new Pen(Color.FromArgb(236, 238, 242), 1f))
            {
                DrawRound(g, p, iconBox, 8f);
            }
            Color ic = Color.FromArgb(108, 115, 126);
            if (iconKind == 0) DrawMonitorIcon(g, iconBox.X + 8f, iconBox.Y + 8f, 16f, ic);
            else if (iconKind == 1) DrawMenuIcon(g, iconBox.X + 8f, iconBox.Y + 8f, 16f, ic);
            else if (iconKind == 2) DrawLinkIcon(g, iconBox.X + 8f, iconBox.Y + 8f, 16f, ic);
            else DrawRocketIcon(g, iconBox.X + 8f, iconBox.Y + 8f, 16f, ic);

            DrawStr(g, title, fButton, CText, rect.X + 58f, rect.Y + 12f, rect.Width - 110f, 20f, StringAlignment.Near, StringAlignment.Center, false, true);
            DrawStr(g, desc, fSmall, Color.FromArgb(139, 145, 155), rect.X + 58f, rect.Y + 31f, rect.Width - 110f, 18f, StringAlignment.Near, StringAlignment.Center, false, true);
            DrawSwitch(g, rect.X + rect.Width - 54f, rect.Y + 21f, on);
            hotspots.Add(new Hotspot(id, rect));
        }

        private void DrawProgress(Graphics g)
        {
            DrawPageHead(g, "正在安装", "正在安装 SKYEditor", StatusText());
            DrawStr(g, ((int)Math.Round(progress)) + "%", fPercent, CText, 80f, 154f, 220f, 42f, StringAlignment.Near, StringAlignment.Center, false, false);

            RectangleF track = new RectangleF(80f, 202f, 620f, 6f);
            using (SolidBrush tb = new SolidBrush(CTrack))
            {
                FillRound(g, tb, track, 3f);
            }
            float fillWidth = (float)(620f * Math.Max(0.0, Math.Min(100.0, progress)) / 100.0);
            if (fillWidth > 0.5f)
            {
                RectangleF fill = new RectangleF(80f, 202f, Math.Max(6f, fillWidth), 6f);
                using (SolidBrush fb = new SolidBrush(CAccent))
                {
                    FillRound(g, fb, fill, 3f);
                }
            }

            int active = ActiveStageIndex();
            float y = 230f;
            for (int i = 0; i < StageLabels.Length; i++)
            {
                bool done = progress >= 100 || (active >= 0 && i < active);
                bool isActive = i == active && progress < 100;
                Color dot = isActive ? CAccent : (done ? CSuccess : Color.FromArgb(205, 210, 218));
                float dotX = 83f;
                float dotY = y + 13f;
                using (SolidBrush db = new SolidBrush(dot))
                {
                    g.FillEllipse(db, dotX, dotY, 8f, 8f);
                }
                if (done)
                {
                    using (Pen cp = new Pen(Color.White, 1.5f))
                    {
                        g.DrawLines(cp, new PointF[]
                        {
                            new PointF(dotX + 2f, dotY + 4f),
                            new PointF(dotX + 3.6f, dotY + 5.6f),
                            new PointF(dotX + 6.2f, dotY + 2.6f)
                        });
                    }
                }
                Color txtColor = isActive ? Color.FromArgb(63, 70, 80) : (done ? Color.FromArgb(108, 115, 126) : Color.FromArgb(154, 160, 170));
                DrawStr(g, StageLabels[i], fBody, txtColor, 102f, y, 400f, 28f, StringAlignment.Near, StringAlignment.Center, false, false);
                y += 28f;
            }

            DrawStr(g, LogText(), fSmall, Color.FromArgb(139, 145, 155), 80f, 382f, 620f, 18f, StringAlignment.Near, StringAlignment.Center, false, true);
        }

        private void DrawFinish(Graphics g)
        {
            float cx = 390f;
            RectangleF mark = new RectangleF(cx - 31f, 108f, 62f, 62f);
            using (SolidBrush sb = new SolidBrush(CSuccess))
            {
                g.FillEllipse(sb, mark);
            }
            using (Pen cp = new Pen(Color.White, 4f))
            {
                cp.StartCap = LineCap.Round;
                cp.EndCap = LineCap.Round;
                cp.LineJoin = LineJoin.Round;
                g.DrawLines(cp, new PointF[]
                {
                    new PointF(cx - 14f, 140f),
                    new PointF(cx - 4f, 150f),
                    new PointF(cx + 15f, 128f)
                });
            }

            using (SolidBrush db = new SolidBrush(CAccent))
            {
                g.FillEllipse(db, cx - 38f, 193f, 5f, 5f);
            }
            DrawStr(g, "安装完成", fEyebrow, Color.FromArgb(154, 160, 170), cx - 29f, 187f, 200f, 16f, StringAlignment.Near, StringAlignment.Center, false, false);
            DrawStr(g, "SKYEditor 已准备好", fH2, CText, 0f, 198f, 780f, 48f, StringAlignment.Center, StringAlignment.Center, false, false);
            DrawStr(g, "编辑器、运行时和插件已经安装到这台电脑。", fLede, CLede, 0f, 240f, 780f, 20f, StringAlignment.Center, StringAlignment.Center, false, false);

            string path = installPath ?? string.Empty;
            SizeF ps = Measure(g, path, fSmall);
            float pillW = Math.Min(620f, ps.Width + 44f);
            RectangleF pill = new RectangleF(cx - pillW / 2f, 272f, pillW, 28f);
            using (SolidBrush pb = new SolidBrush(CCard))
            {
                FillRound(g, pb, pill, 14f);
            }
            DrawPinIcon(g, pill.X + 14f, pill.Y + 7f, 14f, CMuted);
            DrawStr(g, path, fSmall, Color.FromArgb(108, 115, 126), pill.X + 34f, pill.Y, pill.Width - 44f, pill.Height, StringAlignment.Near, StringAlignment.Center, false, true);

            RectangleF launchRow = new RectangleF(170f, 314f, 440f, 54f);
            using (SolidBrush lb = new SolidBrush(CCard))
            {
                FillRound(g, lb, launchRow, 12f);
            }
            DrawStr(g, "立即启动 SKYEditor", fButton, CText, 188f, 320f, 320f, 22f, StringAlignment.Near, StringAlignment.Center, false, false);
            DrawStr(g, "打开编辑器并进入首页。", fSmall, Color.FromArgb(139, 145, 155), 188f, 339f, 320f, 18f, StringAlignment.Near, StringAlignment.Center, false, false);
            DrawSwitch(g, launchRow.X + launchRow.Width - 54f, launchRow.Y + 16f, finishLaunch);
            hotspots.Add(new Hotspot("finishLaunch", launchRow));

            RectangleF done = new RectangleF(266f, 392f, 110f, 38f);
            DrawButton(g, done, "完成", true, true, hoverId == "finishDone");
            hotspots.Add(new Hotspot("finishDone", done));

            RectangleF folder = new RectangleF(392f, 392f, 130f, 38f);
            DrawStr(g, "打开安装目录", fSmall, hoverId == "finishFolder" ? CText : CMuted, folder.X, folder.Y, folder.Width, folder.Height, StringAlignment.Center, StringAlignment.Center, false, false);
            using (Pen up = new Pen(Color.FromArgb(190, 196, 205), 1f))
            {
                float tw = Measure(g, "打开安装目录", fSmall).Width;
                float fx = folder.X + folder.Width / 2f;
                g.DrawLine(up, fx - tw / 2f, folder.Y + 28f, fx + tw / 2f, folder.Y + 28f);
            }
            hotspots.Add(new Hotspot("finishFolder", folder));
        }

        private void DrawToast(Graphics g)
        {
            if (string.IsNullOrEmpty(toastText))
            {
                return;
            }
            SizeF size = Measure(g, toastText, fBody);
            float w = Math.Min(700f, size.Width + 28f);
            float h = 30f;
            RectangleF rect = new RectangleF((780f - w) / 2f, 472f, w, h);
            using (SolidBrush bg = new SolidBrush(Color.FromArgb(236, 31, 35, 43)))
            {
                FillRound(g, bg, rect, 15f);
            }
            DrawStr(g, toastText, fBody, Color.White, rect.X + 14f, rect.Y, rect.Width - 28f, rect.Height, StringAlignment.Center, StringAlignment.Center, false, true);
        }

        // ---------------- Text via GDI ----------------

        private void DrawStr(Graphics g, string text, IntPtr font, Color color, float x, float y, float w, float h,
            StringAlignment align, StringAlignment valign, bool wrap, bool ellipsis)
        {
            if (string.IsNullOrEmpty(text) || font == IntPtr.Zero)
            {
                return;
            }
            int left = (int)Math.Floor(x * scale);
            int top = (int)Math.Floor(y * scale);
            int right = (int)Math.Ceiling((x + w) * scale);
            int bottom = (int)Math.Ceiling((y + h) * scale);
            if (right <= left) right = left + 1;
            if (bottom <= top) bottom = top + 1;

            GraphicsState state = g.Save();
            g.ResetTransform();
            IntPtr hdc = g.GetHdc();
            IntPtr oldFont = NativeGdi.SelectObject(hdc, font);
            NativeGdi.SetTextColor(hdc, ColorRef(color));
            NativeGdi.SetBkMode(hdc, 1);
            uint flags = NativeGdi.DT_SINGLELINE | NativeGdi.DT_VCENTER | NativeGdi.DT_NOPREFIX;
            if (align == StringAlignment.Center) flags |= NativeGdi.DT_CENTER;
            else if (align == StringAlignment.Far) flags |= NativeGdi.DT_RIGHT;
            if (ellipsis) flags |= NativeGdi.DT_END_ELLIPSIS;
            NativeGdi.RECT rc = new NativeGdi.RECT();
            rc.Left = left;
            rc.Top = top;
            rc.Right = right;
            rc.Bottom = bottom;
            NativeGdi.DrawTextExW(hdc, text, text.Length, ref rc, flags, IntPtr.Zero);
            NativeGdi.SelectObject(hdc, oldFont);
            g.ReleaseHdc(hdc);
            g.Restore(state);
        }

        private SizeF Measure(Graphics g, string text, IntPtr font)
        {
            if (string.IsNullOrEmpty(text) || font == IntPtr.Zero)
            {
                return new SizeF(0f, 0f);
            }
            GraphicsState state = g.Save();
            g.ResetTransform();
            IntPtr hdc = g.GetHdc();
            IntPtr oldFont = NativeGdi.SelectObject(hdc, font);
            NativeGdi.SIZE size;
            NativeGdi.GetTextExtentPoint32W(hdc, text, text.Length, out size);
            NativeGdi.SelectObject(hdc, oldFont);
            g.ReleaseHdc(hdc);
            g.Restore(state);
            return new SizeF(size.cx / scale, size.cy / scale);
        }

        // ---------------- Drawing primitives ----------------

        private static GraphicsPath RoundedPath(RectangleF rect, float radius)
        {
            GraphicsPath path = new GraphicsPath();
            float max = Math.Min(rect.Width, rect.Height) / 2f;
            if (radius > max) radius = max;
            if (radius <= 0.01f)
            {
                path.AddRectangle(rect);
                path.CloseFigure();
                return path;
            }
            float d = radius * 2f;
            path.AddArc(rect.X, rect.Y, d, d, 180f, 90f);
            path.AddArc(rect.Right - d, rect.Y, d, d, 270f, 90f);
            path.AddArc(rect.Right - d, rect.Bottom - d, d, d, 0f, 90f);
            path.AddArc(rect.X, rect.Bottom - d, d, d, 90f, 90f);
            path.CloseFigure();
            return path;
        }

        private static void FillRound(Graphics g, Brush brush, RectangleF rect, float radius)
        {
            using (GraphicsPath path = RoundedPath(rect, radius))
            {
                g.FillPath(brush, path);
            }
        }

        private static void DrawRound(Graphics g, Pen pen, RectangleF rect, float radius)
        {
            using (GraphicsPath path = RoundedPath(rect, radius))
            {
                g.DrawPath(pen, path);
            }
        }

        private void DrawButton(Graphics g, RectangleF rect, string text, bool primary, bool enabled, bool hover)
        {
            if (primary)
            {
                Color fill = !enabled ? Color.FromArgb(179, 200, 248) : (hover ? CAccentStrong : CAccent);
                using (SolidBrush b = new SolidBrush(fill))
                {
                    FillRound(g, b, rect, 8f);
                }
                DrawStr(g, text, fButton, Color.White, rect.X, rect.Y, rect.Width, rect.Height, StringAlignment.Center, StringAlignment.Center, false, false);
            }
            else
            {
                using (SolidBrush b = new SolidBrush(hover ? Color.FromArgb(247, 248, 250) : Color.White))
                {
                    FillRound(g, b, rect, 8f);
                }
                using (Pen p = new Pen(CBorderStrong, 1f))
                {
                    DrawRound(g, p, rect, 8f);
                }
                DrawStr(g, text, fButton, Color.FromArgb(77, 84, 94), rect.X, rect.Y, rect.Width, rect.Height, StringAlignment.Center, StringAlignment.Center, false, false);
            }
        }

        private void DrawSwitch(Graphics g, float x, float y, bool on)
        {
            RectangleF track = new RectangleF(x, y, 40f, 22f);
            using (SolidBrush b = new SolidBrush(on ? CAccent : Color.FromArgb(213, 217, 224)))
            {
                FillRound(g, b, track, 11f);
            }
            using (SolidBrush knob = new SolidBrush(Color.White))
            {
                g.FillEllipse(knob, on ? x + 21f : x + 3f, y + 3f, 16f, 16f);
            }
        }

        private void DrawCheck(Graphics g, RectangleF rect, bool on)
        {
            if (on)
            {
                using (SolidBrush b = new SolidBrush(CAccent))
                {
                    FillRound(g, b, rect, 4f);
                }
                using (Pen p = new Pen(Color.White, 1.9f))
                {
                    p.StartCap = LineCap.Round;
                    p.EndCap = LineCap.Round;
                    p.LineJoin = LineJoin.Round;
                    g.DrawLines(p, new PointF[]
                    {
                        new PointF(rect.X + 3.6f, rect.Y + 8.4f),
                        new PointF(rect.X + 6.8f, rect.Y + 11.4f),
                        new PointF(rect.X + 12.4f, rect.Y + 5.2f)
                    });
                }
            }
            else
            {
                FillRound(g, Brushes.White, rect, 4f);
                using (Pen p = new Pen(CInputBorder, 1.2f))
                {
                    DrawRound(g, p, rect, 4f);
                }
            }
        }

        // ---------------- Icons ----------------

        private static Pen IconPen(Color c)
        {
            Pen p = new Pen(c, 1.45f);
            p.StartCap = LineCap.Round;
            p.EndCap = LineCap.Round;
            p.LineJoin = LineJoin.Round;
            return p;
        }

        private static void DrawFolderIcon(Graphics g, float x, float y, float s, Color c)
        {
            using (Pen p = IconPen(c))
            {
                float u = s / 16f;
                GraphicsPath path = new GraphicsPath();
                path.AddLines(new PointF[]
                {
                    new PointF(x + 1.5f * u, y + 4.5f * u),
                    new PointF(x + 6.5f * u, y + 4.5f * u),
                    new PointF(x + 8f * u, y + 6.2f * u),
                    new PointF(x + 14.5f * u, y + 6.2f * u),
                    new PointF(x + 14.5f * u, y + 13f * u),
                    new PointF(x + 1.5f * u, y + 13f * u)
                });
                path.CloseFigure();
                g.DrawPath(p, path);
                path.Dispose();
            }
        }

        private static void DrawGlobeIcon(Graphics g, float x, float y, float s, Color c)
        {
            using (Pen p = IconPen(c))
            {
                float u = s / 16f;
                g.DrawEllipse(p, x + 1f * u, y + 1f * u, 14f * u, 14f * u);
                g.DrawEllipse(p, x + 4.5f * u, y + 1f * u, 7f * u, 14f * u);
                g.DrawLine(p, x + 1f * u, y + 8f * u, x + 15f * u, y + 8f * u);
            }
        }

        private static void DrawMonitorIcon(Graphics g, float x, float y, float s, Color c)
        {
            using (Pen p = IconPen(c))
            {
                float u = s / 16f;
                RectangleF r = new RectangleF(x + 1.5f * u, y + 2.5f * u, 13f * u, 9f * u);
                using (GraphicsPath path = RoundedPath(r, 1.8f * u))
                {
                    g.DrawPath(p, path);
                }
                g.DrawLine(p, x + 5.5f * u, y + 13.6f * u, x + 10.5f * u, y + 13.6f * u);
                g.DrawLine(p, x + 8f * u, y + 11.5f * u, x + 8f * u, y + 13.6f * u);
            }
        }

        private static void DrawMenuIcon(Graphics g, float x, float y, float s, Color c)
        {
            using (Pen p = IconPen(c))
            {
                float u = s / 16f;
                g.DrawLine(p, x + 2.5f * u, y + 4.5f * u, x + 13.5f * u, y + 4.5f * u);
                g.DrawLine(p, x + 2.5f * u, y + 8f * u, x + 13.5f * u, y + 8f * u);
                g.DrawLine(p, x + 2.5f * u, y + 11.5f * u, x + 13.5f * u, y + 11.5f * u);
            }
        }

        private static void DrawLinkIcon(Graphics g, float x, float y, float s, Color c)
        {
            using (Pen p = IconPen(c))
            {
                float u = s / 16f;
                g.DrawArc(p, x + 1.5f * u, y + 5f * u, 7f * u, 6f * u, 135f, 200f);
                g.DrawArc(p, x + 7.5f * u, y + 5f * u, 7f * u, 6f * u, -45f, 200f);
                g.DrawLine(p, x + 5.8f * u, y + 9.5f * u, x + 10.2f * u, y + 6.5f * u);
            }
        }

        private static void DrawRocketIcon(Graphics g, float x, float y, float s, Color c)
        {
            using (Pen p = IconPen(c))
            {
                float u = s / 16f;
                g.DrawEllipse(p, x + 5.5f * u, y + 1.8f * u, 5f * u, 5f * u);
                GraphicsPath path = new GraphicsPath();
                path.AddBezier(
                    x + 5.5f * u, y + 6.8f * u,
                    x + 3f * u, y + 9f * u,
                    x + 2.8f * u, y + 11.5f * u,
                    x + 4f * u, y + 13.5f * u);
                path.AddBezier(
                    x + 4f * u, y + 13.5f * u,
                    x + 6f * u, y + 13f * u,
                    x + 8f * u, y + 11.5f * u,
                    x + 9.5f * u, y + 9.8f * u);
                g.DrawPath(p, path);
                path.Dispose();
                g.DrawLine(p, x + 5.5f * u, y + 11f * u, x + 3f * u, y + 14.5f * u);
            }
        }

        private static void DrawPinIcon(Graphics g, float x, float y, float s, Color c)
        {
            using (Pen p = IconPen(c))
            {
                float u = s / 16f;
                GraphicsPath path = new GraphicsPath();
                path.AddBezier(
                    x + 8f * u, y + 14.5f * u,
                    x + 3f * u, y + 9f * u,
                    x + 3f * u, y + 3f * u,
                    x + 8f * u, y + 2f * u);
                path.AddBezier(
                    x + 8f * u, y + 2f * u,
                    x + 13f * u, y + 3f * u,
                    x + 13f * u, y + 9f * u,
                    x + 8f * u, y + 14.5f * u);
                path.CloseFigure();
                g.DrawPath(p, path);
                path.Dispose();
                g.DrawEllipse(p, x + 6.2f * u, y + 5.4f * u, 3.6f * u, 3.6f * u);
            }
        }

        private static void DrawChevron(Graphics g, float x, float y, Color c)
        {
            using (Pen p = IconPen(c))
            {
                g.DrawLines(p, new PointF[]
                {
                    new PointF(x, y),
                    new PointF(x + 4f, y + 4f),
                    new PointF(x + 8f, y)
                });
            }
        }

        private sealed class Hotspot
        {
            internal readonly string Id;
            internal readonly RectangleF Rect;

            internal Hotspot(string id, RectangleF rect)
            {
                Id = id;
                Rect = rect;
            }
        }
    }
}
