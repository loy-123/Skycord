// Skycord Standalone Online Installer (Native .NET WPF GUI)
// Downloads the complete latest Skycord suite directly from GitHub (loy-123/Skycord),
// extracts all data, plugins, themes & assets cleanly into %APPDATA%\skycord while preserving user settings,
// patches Discord natively (works with or without Node.js!), sets up the optional watcher, and restarts Discord.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;
using System.Xml;

#if !PS_HOST
[assembly: AssemblyTitle("Skycord Online Installer")]
[assembly: AssemblyDescription("Official standalone online installer for the Skycord Discord client mod")]
[assembly: AssemblyCompany("Skycord")]
[assembly: AssemblyProduct("Skycord")]
[assembly: AssemblyCopyright("Copyright (c) Skycord")]
[assembly: AssemblyVersion("2.0.0.0")]
[assembly: AssemblyFileVersion("2.0.0.0")]
#endif

namespace SkycordInstaller
{
    public class DiscordInstall
    {
        public string Name;
        public string Dir;
        public string LatestApp;
        public string Version;
        public string ExeName;
        public List<string> CoreIndexFiles = new List<string>();
        public override string ToString() { return Name + " (" + Version + ")"; }
    }

    public class InstallTarget
    {
        public string Kind; // "all" | "discord" | "client"
        public DiscordInstall Discord;
        public string Label;
        public override string ToString() { return Label; }
    }

    public static class Program
    {
        private const string REPO_OWNER = "loy-123";
        private const string REPO_NAME = "Skycord";
        private const string REPO_BRANCH = "main";
        private const string ZIP_URL_PRIMARY = "https://codeload.github.com/loy-123/Skycord/zip/refs/heads/main";
        private const string ZIP_URL_FALLBACK = "https://github.com/loy-123/Skycord/archive/refs/heads/main.zip";
        private const string CLIENT_EXE_URL = "https://github.com/loy-123/Skycord/releases/download/desktop-latest/Skycord.exe";
        private const string COMMIT_API_URL = "https://api.github.com/repos/loy-123/Skycord/commits/main";
        private const string MARKER = "/*SKYCORD*/";
        private static readonly string[] LEGACY_MARKERS = { "/*BEECORD*/", "/*BLXSTNCORD*/", "/*FAKECORD*/" };

        private static readonly string AppData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        private static readonly string LocalAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        private static readonly string TargetRoot = System.IO.Path.Combine(AppData, "skycord");
        private static readonly string TargetData = System.IO.Path.Combine(TargetRoot, "data");
        private static readonly string TargetPlugins = System.IO.Path.Combine(TargetRoot, "plugins");
        private static readonly string TargetThemes = System.IO.Path.Combine(TargetRoot, "themes");
        private static readonly string TargetAssets = System.IO.Path.Combine(TargetRoot, "assets");
        private static readonly string TargetLogs = System.IO.Path.Combine(TargetRoot, "logs");
        private static readonly string TargetClientExe = System.IO.Path.Combine(TargetRoot, "Skycord.exe");
        private static readonly string LegacyBeecord = System.IO.Path.Combine(AppData, "beecord");

        private static Window _win;
        private static Canvas _starsCanvas;
        private static Grid _langView, _mainView;
        private static Image _brandLogo, _langLogo;
        private static Border _brandFallback, _langFallback;
        private static TextBlock _langSubtitle, _langGatePill, _langHint;
        private static Button _langContinueBtn, _langMinBtn, _langCloseBtn, _langSwitchBtn;
        private static Dictionary<string, Border> _langCards = new Dictionary<string, Border>();
        private static Dictionary<string, Border> _langBadges = new Dictionary<string, Border>();
        private static Dictionary<string, TextBlock> _langChecks = new Dictionary<string, TextBlock>();

        private static TextBlock _sideSub, _sidePipelineTitle, _sideSourceTitle, _cardDiscordTitle, _cardSourceTitle, _cardNodeTitle, _logHeaderTitle;
        private static TextBlock _heroTitle, _heroSub, _statusPillText, _repoShaText, _installedCountText;
        private static Border _statusPill;
        private static ComboBox _discordCombo;
        private static Ellipse _discordDot, _sourceDot, _nodeDot;
        private static TextBlock _discordMeta, _sourceVal, _sourceMeta, _nodeVal, _nodeMeta;
        private static CheckBox _chkPreserve, _chkIcons, _chkRestart;
        private static TextBlock _progLabel, _progPct;
        private static Border _progFill, _progTrack;
        private static TextBox _logBox;
        private static Button _installBtn, _uninstallBtn, _launchBtn, _folderBtn, _discordLogBtn, _copyLogBtn, _minBtn, _closeBtn;
        private static Border[] _stepCards = new Border[4];
        private static Ellipse[] _stepDots = new Ellipse[4];
        private static TextBlock[] _stepLabels = new TextBlock[4];
        private static TextBlock[] _stepNums = new TextBlock[4];

        private static List<DiscordInstall> _discords = new List<DiscordInstall>();
        private static string _nodeExe = null;
        private static string _nodeVersion = null;
        private static string _latestSha = null;
        private static bool _busy = false;
        private static bool _enteredMain = false;
        private static bool _alreadyInstalled = false;
        private static int _localPluginsCount = 0;
        private static string _lang = "en";
        private static CancellationTokenSource _cts = null;

        private static readonly string[] SUPPORTED_LANGS = { "en", "pl", "de", "es", "fr", "ru" };

        private static Dictionary<string, Dictionary<string, string>> _i18n = BuildTranslations();

        private static Dictionary<string, Dictionary<string, string>> BuildTranslations()
        {
            var d = new Dictionary<string, Dictionary<string, string>>();

            d["en"] = new Dictionary<string, string>
            {
                {"gate_sub", "Select your preferred language before continuing."},
                {"gate_hint", "Click a language to preview, then press Continue (or double-click)."},
                {"gate_continue", "Continue  \u2192"},
                {"online_installer", "ONLINE INSTALLER"},
                {"install_pipeline", "INSTALL PIPELINE"},
                {"step0", "System Check"},
                {"step1", "Download Files"},
                {"step2", "Patch Discord"},
                {"step3", "Ready"},
                {"github_source", "GITHUB SOURCE"},
                {"checking_build", "checking latest build..."},
                {"live_archive", "live archive"},
                {"hero_install", "Install Skycord"},
                {"hero_update", "Update Skycord"},
                {"hero_sub", "Downloads every Skycord plugin, theme, font & core module straight from GitHub."},
                {"pill_ready", "READY"},
                {"pill_downloading", "DOWNLOADING"},
                {"pill_installing", "INSTALLING"},
                {"pill_installed", "INSTALLED"},
                {"pill_failed", "FAILED"},
                {"pill_uninstalling", "UNINSTALLING"},
                {"pill_restored", "RESTORED"},
                {"pill_error", "ERROR"},
                {"card_discord", "DISCORD CLIENT"},
                {"card_source", "PACKAGE SOURCE"},
                {"card_node", "AUTO-UPDATER"},
                {"source_val", "GitHub Full Suite"},
                {"source_meta_default", "All plugins, themes & assets"},
                {"source_meta_commit", "Latest commit {0} (live)"},
                {"discord_patched", "Patched with Skycord"},
                {"discord_ready", "Ready to patch"},
                {"discord_missing", "Discord not found"},
                {"discord_missing_meta", "Install & open Discord once first"},
                {"node_ready", "Background auto-updater ready"},
                {"node_standalone", "Standalone Mode"},
                {"node_standalone_meta", "Works without Node (optional)"},
                {"installed_plugins", "Installed: {0} plugins"},
                {"local_plugins", "Local files: {0} plugins"},
                {"not_installed", "Not installed yet"},
                {"chk_preserve", "Keep my config, DM folders & themes"},
                {"chk_icons", "Apply Skycord icon"},
                {"chk_restart", "Auto-restart Discord"},
                {"prog_ready", "Ready to download and install Skycord."},
                {"prog_connecting", "Connecting to GitHub (loy-123/Skycord)..."},
                {"prog_dl_total", "Downloading Skycord... {0:F2} / {1:F2} MB"},
                {"prog_dl", "Downloading Skycord... {0:F2} MB"},
                {"prog_dl_done", "Download complete ({0:F2} MB)."},
                {"prog_prep", "Preparing %APPDATA%\\skycord..."},
                {"prog_extract", "Extracting Skycord core, plugins, themes & assets..."},
                {"prog_extract_n", "Extracting files... ({0}/{1})"},
                {"prog_patch", "Patching {0} core..."},
                {"prog_icons", "Applying Skycord icon to Discord..."},
                {"prog_watcher", "Activating background auto-updater..."},
                {"prog_restart", "Restarting {0}..."},
                {"prog_success", "Skycord installed successfully!"},
                {"prog_fail", "Install failed: {0}"},
                {"prog_uninst_start", "Stopping watcher & restoring Discord..."},
                {"prog_uninst_clean", "Cleaning up..."},
                {"prog_uninst_done", "Skycord uninstalled. Discord restored."},
                {"activity_log", "ACTIVITY LOG"},
                {"btn_discord_log", "Discord Log"},
                {"btn_copy", "Copy"},
                {"btn_copied", "Copied!"},
                {"btn_install", "Install Skycord"},
                {"btn_install_all", "Install All"},
                {"btn_install_client", "Install Skycord Client"},
                {"btn_update", "Update / Reinstall"},
                {"btn_uninstall", "Uninstall"},
                {"btn_launch", "Launch Discord"},
                {"btn_launch_client", "Launch Skycord"},
                {"btn_folder", "Open Folder"},
                {"target_all", "Install All (Discord + Phoenix + Client)"},
                {"target_all_meta", "Regular Discord + Phoenix + Skycord.exe"},
                {"target_client", "Skycord Client Only (Skycord.exe)"},
                {"target_client_installed", "Skycord.exe installed (Phoenix-Proof)"},
                {"target_client_ready", "Standalone WebView2 app (Phoenix-Proof)"},
                {"prog_dl_client_total", "Downloading Skycord Client... {0:F1} / {1:F1} MB"},
                {"prog_dl_client", "Downloading Skycord Client... {0:F1} MB"},
                {"prog_client_shortcuts", "Installing Skycord.exe & Desktop shortcuts..."},
                {"uninst_title", "Uninstall Skycord"},
                {"uninst_confirm", "Remove Skycord from {0} and restore original Discord files?\n\n(Your config & DM folders in %APPDATA%\\skycord will be kept safely.)"},
                {"uninst_confirm_all", "Uninstall Skycord from ALL Discord clients, remove Skycord.exe & shortcuts, and restore original Discord files?\n\n(Your config & DM folders in %APPDATA%\\skycord will be kept safely.)"},
                {"uninst_confirm_client", "Remove standalone Skycord Client (Skycord.exe) and its shortcuts?\n\n(Your config, DM folders & Discord mod stay untouched.)"},
                {"log_ready", "Skycord Online Installer ready (GitHub: {0}/{1} @ {2})."},
                {"log_detected", "Detected {0}."},
                {"log_no_discord", "WARNING: Discord desktop app was not found in %LOCALAPPDATA%\\Discord."},
                {"log_start", "Starting online installation for {0} ({1})..."},
                {"log_success", "SUCCESS! Open Discord and click the Cloud icon next to Inbox."},
                {"log_success_all", "SUCCESS! Installed All: Regular Discord patched + Phoenix handled + standalone Skycord Client (Skycord.exe) ready on Desktop!"}
            };

            d["pl"] = new Dictionary<string, string>
            {
                {"gate_sub", "Wybierz preferowany j\u0119zyk przed przej\u015bciem do instalacji."},
                {"gate_hint", "Kliknij j\u0119zyk, aby podejrze\u0107, a potem kliknij Kontynuuj (lub kliknij dwukrotnie)."},
                {"gate_continue", "Kontynuuj  \u2192"},
                {"online_installer", "INSTALATOR ONLINE"},
                {"install_pipeline", "ETAPY INSTALACJI"},
                {"step0", "Sprawdzenie"},
                {"step1", "Pobieranie"},
                {"step2", "Patch Discorda"},
                {"step3", "Gotowe"},
                {"github_source", "\u0179R\u00d3D\u0141O GITHUB"},
                {"checking_build", "sprawdzanie wersji..."},
                {"live_archive", "archiwum online"},
                {"hero_install", "Zainstaluj Skycord"},
                {"hero_update", "Zaktualizuj Skycord"},
                {"hero_sub", "Pobiera wszystkie pluginy, motywy, czcionki i modu\u0142y Skycord prosto z GitHuba."},
                {"pill_ready", "GOTOWY"},
                {"pill_downloading", "POBIERANIE"},
                {"pill_installing", "INSTALOWANIE"},
                {"pill_installed", "ZAINSTALOWANO"},
                {"pill_failed", "B\u0141\u0104D"},
                {"pill_uninstalling", "ODINSTALOWYWANIE"},
                {"pill_restored", "PRZYWR\u00d3CONO"},
                {"pill_error", "B\u0141\u0104D"},
                {"card_discord", "KLIENT DISCORD"},
                {"card_source", "PAKIET ONLINE"},
                {"card_node", "AUTO-AKTUALIZACJA"},
                {"source_val", "Pe\u0142ny pakiet GitHub"},
                {"source_meta_default", "Wszystkie pluginy, motywy i zasoby"},
                {"source_meta_commit", "Najnowszy commit {0} (live)"},
                {"discord_patched", "Zainstalowano Skycord"},
                {"discord_ready", "Gotowy do instalacji"},
                {"discord_missing", "Nie znaleziono Discorda"},
                {"discord_missing_meta", "Zainstaluj i uruchom Discord raz"},
                {"node_ready", "Watcher w tle gotowy"},
                {"node_standalone", "Tryb samodzielny"},
                {"node_standalone_meta", "Dzia\u0142a bez Node.js (opcjonalne)"},
                {"installed_plugins", "Zainstalowano: {0} plugin\u00f3w"},
                {"local_plugins", "Lokalne pliki: {0} plugin\u00f3w"},
                {"not_installed", "Jeszcze niezainstalowany"},
                {"chk_preserve", "Zachowaj config, foldery DM i motywy"},
                {"chk_icons", "Ustaw ikon\u0119 Skycord"},
                {"chk_restart", "Zrestartuj Discord po instalacji"},
                {"prog_ready", "Gotowy do pobrania i zainstalowania Skycord."},
                {"prog_connecting", "\u0141\u0105czenie z GitHub (loy-123/Skycord)..."},
                {"prog_dl_total", "Pobieranie Skycord... {0:F2} / {1:F2} MB"},
                {"prog_dl", "Pobieranie Skycord... {0:F2} MB"},
                {"prog_dl_done", "Pobieranie zako\u0144czone ({0:F2} MB)."},
                {"prog_prep", "Przygotowywanie %APPDATA%\\skycord..."},
                {"prog_extract", "Wypakowywanie rdzenia, plugin\u00f3w, motyw\u00f3w i zasob\u00f3w..."},
                {"prog_extract_n", "Wypakowywanie plik\u00f3w... ({0}/{1})"},
                {"prog_patch", "Patchowanie rdzenia {0}..."},
                {"prog_icons", "Ustawianie ikony Skycord dla Discorda..."},
                {"prog_watcher", "Uruchamianie auto-aktualizatora w tle..."},
                {"prog_restart", "Restartowanie {0}..."},
                {"prog_success", "Skycord zosta\u0142 zainstalowany pomy\u015blnie!"},
                {"prog_fail", "Instalacja nie powiod\u0142a si\u0119: {0}"},
                {"prog_uninst_start", "Zatrzymywanie watchera i przywracanie Discorda..."},
                {"prog_uninst_clean", "Czyszczenie plik\u00f3w..."},
                {"prog_uninst_done", "Odinstalowano Skycord. Discord przywr\u00f3cony."},
                {"activity_log", "DZIENNIK AKTYWNO\u015aCI"},
                {"btn_discord_log", "Log Discorda"},
                {"btn_copy", "Kopiuj"},
                {"btn_copied", "Skopiowano!"},
                {"btn_install", "Zainstaluj Skycord"},
                {"btn_install_all", "Zainstaluj wszystko"},
                {"btn_install_client", "Zainstaluj Skycord Client"},
                {"btn_update", "Aktualizuj / Przeinstaluj"},
                {"btn_uninstall", "Odinstaluj"},
                {"btn_launch", "Uruchom Discord"},
                {"btn_launch_client", "Uruchom Skycord"},
                {"btn_folder", "Otw\u00f3rz folder"},
                {"target_all", "Install All (Discord + Phoenix + Klient)"},
                {"target_all_meta", "Zwyk\u0142y Discord + Phoenix + Skycord.exe"},
                {"target_client", "Tylko Skycord Client (Skycord.exe)"},
                {"target_client_installed", "Skycord.exe zainstalowany (Phoenix-Proof)"},
                {"target_client_ready", "Samodzielna aplikacja WebView2 (Phoenix-Proof)"},
                {"prog_dl_client_total", "Pobieranie Skycord Client... {0:F1} / {1:F1} MB"},
                {"prog_dl_client", "Pobieranie Skycord Client... {0:F1} MB"},
                {"prog_client_shortcuts", "Instalowanie Skycord.exe i skr\u00f3t\u00f3w na pulpicie..."},
                {"uninst_title", "Odinstaluj Skycord"},
                {"uninst_confirm", "Usun\u0105\u0107 Skycord z {0} i przywr\u00f3ci\u0107 oryginalne pliki Discorda?\n\n(Tw\u00f3j config i foldery DM w %APPDATA%\\skycord pozostan\u0105 bezpieczne.)"},
                {"uninst_confirm_all", "Odinstalowa\u0107 Skycord ze WSZYSTKICH klient\u00f3w Discorda, usun\u0105\u0107 Skycord.exe oraz skr\u00f3ty i przywr\u00f3ci\u0107 oryginalne pliki?\n\n(Tw\u00f3j config i foldery DM w %APPDATA%\\skycord pozostan\u0105 bezpieczne.)"},
                {"uninst_confirm_client", "Usun\u0105\u0107 samodzielnego klienta Skycord.exe i jego skr\u00f3ty?\n\n(Tw\u00f3j config, foldery DM i mod na zwyk\u0142ym Discordzie pozostan\u0105 nietkni\u0119te.)"},
                {"log_ready", "Instalator Online Skycord gotowy (GitHub: {0}/{1} @ {2})."},
                {"log_detected", "Wykryto: {0}."},
                {"log_no_discord", "UWAGA: Nie znaleziono aplikacji Discord w %LOCALAPPDATA%\\Discord."},
                {"log_start", "Rozpoczynam instalacj\u0119 online dla {0} ({1})..."},
                {"log_success", "GOTOWE! Otw\u00f3rz Discorda i kliknij ikon\u0119 Chmury obok Skrzynki."},
                {"log_success_all", "GOTOWE! Zainstalowano wszystko: zwyk\u0142y Discord spatchowany + obs\u0142uga Phoenix + Skycord Client (Skycord.exe) na pulpicie!"}
            };

            d["de"] = new Dictionary<string, string>
            {
                {"gate_sub", "W\u00e4hle deine bevorzugte Sprache, um fortzufahren."},
                {"gate_hint", "Klicke auf eine Sprache zur Vorschau und dann auf Weiter."},
                {"gate_continue", "Weiter  \u2192"},
                {"online_installer", "ONLINE-INSTALLER"},
                {"install_pipeline", "INSTALLATIONSSCHRITTE"},
                {"step0", "Systempr\u00fcfung"},
                {"step1", "Dateien laden"},
                {"step2", "Discord patchen"},
                {"step3", "Fertig"},
                {"github_source", "GITHUB-QUELLE"},
                {"checking_build", "pr\u00fcfe neuesten Build..."},
                {"live_archive", "Live-Archiv"},
                {"hero_install", "Skycord installieren"},
                {"hero_update", "Skycord aktualisieren"},
                {"hero_sub", "L\u00e4dt alle Skycord-Plugins, Themes, Schriftarten & Kernmodule direkt von GitHub."},
                {"pill_ready", "BEREIT"},
                {"pill_downloading", "L\u00c4DT HERUNTER"},
                {"pill_installing", "INSTALLIERT"},
                {"pill_installed", "INSTALLIERT"},
                {"pill_failed", "FEHLGESCHLAGEN"},
                {"pill_uninstalling", "DEINSTALLIERT"},
                {"pill_restored", "WIEDERHERGESTELLT"},
                {"pill_error", "FEHLER"},
                {"card_discord", "DISCORD-CLIENT"},
                {"card_source", "PAKETQUELLE"},
                {"card_node", "AUTO-UPDATER"},
                {"source_val", "GitHub Komplettpaket"},
                {"source_meta_default", "Alle Plugins, Themes & Assets"},
                {"source_meta_commit", "Neuester Commit {0} (live)"},
                {"discord_patched", "Mit Skycord gepatcht"},
                {"discord_ready", "Bereit zum Patchen"},
                {"discord_missing", "Discord nicht gefunden"},
                {"discord_missing_meta", "Discord zuerst installieren & starten"},
                {"node_ready", "Hintergrund-Updater bereit"},
                {"node_standalone", "Standalone-Modus"},
                {"node_standalone_meta", "Funktioniert ohne Node (optional)"},
                {"installed_plugins", "Installiert: {0} Plugins"},
                {"local_plugins", "Lokale Dateien: {0} Plugins"},
                {"not_installed", "Noch nicht installiert"},
                {"chk_preserve", "Config, DM-Ordner & Themes behalten"},
                {"chk_icons", "Skycord-Icon anwenden"},
                {"chk_restart", "Discord automatisch neu starten"},
                {"prog_ready", "Bereit zum Herunterladen und Installieren von Skycord."},
                {"prog_connecting", "Verbinde mit GitHub (loy-123/Skycord)..."},
                {"prog_dl_total", "Lade Skycord herunter... {0:F2} / {1:F2} MB"},
                {"prog_dl", "Lade Skycord herunter... {0:F2} MB"},
                {"prog_dl_done", "Download abgeschlossen ({0:F2} MB)."},
                {"prog_prep", "Bereite %APPDATA%\\skycord vor..."},
                {"prog_extract", "Entpacke Kern, Plugins, Themes & Assets..."},
                {"prog_extract_n", "Entpacke Dateien... ({0}/{1})"},
                {"prog_patch", "Patche {0}-Kern..."},
                {"prog_icons", "Wende Skycord-Icon an..."},
                {"prog_watcher", "Aktiviere Hintergrund-Updater..."},
                {"prog_restart", "Starte {0} neu..."},
                {"prog_success", "Skycord erfolgreich installiert!"},
                {"prog_fail", "Installation fehlgeschlagen: {0}"},
                {"prog_uninst_start", "Stoppe Watcher & stelle Discord wieder her..."},
                {"prog_uninst_clean", "R\u00e4ume auf..."},
                {"prog_uninst_done", "Skycord deinstalliert. Discord wiederhergestellt."},
                {"activity_log", "AKTIVIT\u00c4TSPROTOKOLL"},
                {"btn_discord_log", "Discord-Log"},
                {"btn_copy", "Kopieren"},
                {"btn_copied", "Kopiert!"},
                {"btn_install", "Skycord installieren"},
                {"btn_install_all", "Alle installieren"},
                {"btn_install_client", "Skycord Client installieren"},
                {"btn_update", "Aktualisieren / Neu"},
                {"btn_uninstall", "Deinstallieren"},
                {"btn_launch", "Discord starten"},
                {"btn_launch_client", "Skycord starten"},
                {"btn_folder", "Ordner \u00f6ffnen"},
                {"target_all", "Alle (Discord + Phoenix + Client)"},
                {"target_all_meta", "Discord + Phoenix + Skycord.exe"},
                {"target_client", "Nur Skycord Client (Skycord.exe)"},
                {"target_client_installed", "Skycord.exe installiert (Phoenix-Proof)"},
                {"target_client_ready", "Standalone WebView2-App (Phoenix-Proof)"},
                {"prog_dl_client_total", "Lade Skycord Client... {0:F1} / {1:F1} MB"},
                {"prog_dl_client", "Lade Skycord Client... {0:F1} MB"},
                {"prog_client_shortcuts", "Installiere Skycord.exe & Verkn\u00fcpfungen..."},
                {"uninst_title", "Skycord deinstallieren"},
                {"uninst_confirm", "Skycord aus {0} entfernen und Originaldateien wiederherstellen?\n\n(Deine Config & DM-Ordner in %APPDATA%\\skycord bleiben erhalten.)"},
                {"uninst_confirm_all", "Skycord aus ALLEN Discord-Clients entfernen sowie Skycord.exe & Verkn\u00fcpfungen l\u00f6schen?\n\n(Deine Config & DM-Ordner bleiben erhalten.)"},
                {"uninst_confirm_client", "Nur den eigenst\u00e4ndigen Skycord Client (Skycord.exe) entfernen?"},
                {"log_ready", "Skycord Online-Installer bereit (GitHub: {0}/{1} @ {2})."},
                {"log_detected", "Erkannt: {0}."},
                {"log_no_discord", "WARNUNG: Discord wurde nicht in %LOCALAPPDATA%\\Discord gefunden."},
                {"log_start", "Starte Online-Installation f\u00fcr {0} ({1})..."},
                {"log_success", "ERFOLG! \u00d6ffne Discord und klicke auf das Wolken-Symbol neben dem Posteingang."},
                {"log_success_all", "ERFOLG! Alles installiert: Discord gepatcht + Phoenix bereit + Skycord.exe auf dem Desktop!"}
            };

            d["es"] = new Dictionary<string, string>
            {
                {"gate_sub", "Selecciona tu idioma preferido antes de continuar."},
                {"gate_hint", "Haz clic en un idioma para previsualizar y luego pulsa Continuar."},
                {"gate_continue", "Continuar  \u2192"},
                {"online_installer", "INSTALADOR ONLINE"},
                {"install_pipeline", "PASOS DE INSTALACI\u00d3N"},
                {"step0", "Verificaci\u00f3n"},
                {"step1", "Descargar"},
                {"step2", "Parchear Discord"},
                {"step3", "Listo"},
                {"github_source", "FUENTE GITHUB"},
                {"checking_build", "comprobando versi\u00f3n..."},
                {"live_archive", "archivo en vivo"},
                {"hero_install", "Instalar Skycord"},
                {"hero_update", "Actualizar Skycord"},
                {"hero_sub", "Descarga todos los plugins, temas, fuentes y m\u00f3dulos de Skycord desde GitHub."},
                {"pill_ready", "LISTO"},
                {"pill_downloading", "DESCARGANDO"},
                {"pill_installing", "INSTALANDO"},
                {"pill_installed", "INSTALADO"},
                {"pill_failed", "FALL\u00d3"},
                {"pill_uninstalling", "DESINSTALANDO"},
                {"pill_restored", "RESTAURADO"},
                {"pill_error", "ERROR"},
                {"card_discord", "CLIENTE DISCORD"},
                {"card_source", "PAQUETE ONLINE"},
                {"card_node", "AUTO-ACTUALIZADOR"},
                {"source_val", "Suite completa GitHub"},
                {"source_meta_default", "Todos los plugins, temas y recursos"},
                {"source_meta_commit", "\u00daltimo commit {0} (live)"},
                {"discord_patched", "Parcheado con Skycord"},
                {"discord_ready", "Listo para parchear"},
                {"discord_missing", "Discord no encontrado"},
                {"discord_missing_meta", "Instala y abre Discord una vez"},
                {"node_ready", "Actualizador en segundo plano listo"},
                {"node_standalone", "Modo independiente"},
                {"node_standalone_meta", "Funciona sin Node (opcional)"},
                {"installed_plugins", "Instalados: {0} plugins"},
                {"local_plugins", "Archivos locales: {0} plugins"},
                {"not_installed", "A\u00fan no instalado"},
                {"chk_preserve", "Conservar config, carpetas DM y temas"},
                {"chk_icons", "Aplicar icono de Skycord"},
                {"chk_restart", "Reiniciar Discord autom\u00e1ticamente"},
                {"prog_ready", "Listo para descargar e instalar Skycord."},
                {"prog_connecting", "Conectando con GitHub (loy-123/Skycord)..."},
                {"prog_dl_total", "Descargando Skycord... {0:F2} / {1:F2} MB"},
                {"prog_dl", "Descargando Skycord... {0:F2} MB"},
                {"prog_dl_done", "Descarga completada ({0:F2} MB)."},
                {"prog_prep", "Preparando %APPDATA%\\skycord..."},
                {"prog_extract", "Extrayendo n\u00facleo, plugins, temas y recursos..."},
                {"prog_extract_n", "Extrayendo archivos... ({0}/{1})"},
                {"prog_patch", "Parcheando n\u00facleo de {0}..."},
                {"prog_icons", "Aplicando icono de Skycord..."},
                {"prog_watcher", "Activando actualizador en segundo plano..."},
                {"prog_restart", "Reiniciando {0}..."},
                {"prog_success", "\u00a1Skycord instalado correctamente!"},
                {"prog_fail", "Error en la instalaci\u00f3n: {0}"},
                {"prog_uninst_start", "Deteniendo watcher y restaurando Discord..."},
                {"prog_uninst_clean", "Limpiando..."},
                {"prog_uninst_done", "Skycord desinstalado. Discord restaurado."},
                {"activity_log", "REGISTRO DE ACTIVIDAD"},
                {"btn_discord_log", "Log Discord"},
                {"btn_copy", "Copiar"},
                {"btn_copied", "\u00a1Copiado!"},
                {"btn_install", "Instalar Skycord"},
                {"btn_install_all", "Instalar todo"},
                {"btn_install_client", "Instalar Skycord Client"},
                {"btn_update", "Actualizar / Reinstalar"},
                {"btn_uninstall", "Desinstalar"},
                {"btn_launch", "Abrir Discord"},
                {"btn_launch_client", "Abrir Skycord"},
                {"btn_folder", "Abrir carpeta"},
                {"target_all", "Instalar todo (Discord + Phoenix + Cliente)"},
                {"target_all_meta", "Discord + Phoenix + Skycord.exe"},
                {"target_client", "Solo Skycord Client (Skycord.exe)"},
                {"target_client_installed", "Skycord.exe instalado (Phoenix-Proof)"},
                {"target_client_ready", "App independiente WebView2 (Phoenix-Proof)"},
                {"prog_dl_client_total", "Descargando Skycord Client... {0:F1} / {1:F1} MB"},
                {"prog_dl_client", "Descargando Skycord Client... {0:F1} MB"},
                {"prog_client_shortcuts", "Instalando Skycord.exe y accesos directos..."},
                {"uninst_title", "Desinstalar Skycord"},
                {"uninst_confirm", "\u00bfEliminar Skycord de {0} y restaurar los archivos originales de Discord?\n\n(Tu configuraci\u00f3n y carpetas DM en %APPDATA%\\skycord se mantendr\u00e1n a salvo.)"},
                {"uninst_confirm_all", "\u00bfDesinstalar Skycord de TODOS los clientes Discord y eliminar Skycord.exe y accesos directos?"},
                {"uninst_confirm_client", "\u00bfEliminar solo Skycord Client (Skycord.exe) y sus accesos directos?"},
                {"log_ready", "Instalador Online de Skycord listo (GitHub: {0}/{1} @ {2})."},
                {"log_detected", "Detectado: {0}."},
                {"log_no_discord", "AVISO: No se encontr\u00f3 Discord en %LOCALAPPDATA%\\Discord."},
                {"log_start", "Iniciando instalaci\u00f3n online para {0} ({1})..."},
                {"log_success", "\u00a1\u00c9XITO! Abre Discord y haz clic en el icono de la Nube junto a la Bandeja."},
                {"log_success_all", "\u00a1\u00c9XITO! Todo instalado: Discord parcheado + Phoenix listo + Skycord.exe en el escritorio."}
            };

            d["fr"] = new Dictionary<string, string>
            {
                {"gate_sub", "Choisissez votre langue pr\u00e9f\u00e9r\u00e9e avant de continuer."},
                {"gate_hint", "Cliquez sur une langue pour aper\u00e7u, puis appuyez sur Continuer."},
                {"gate_continue", "Continuer  \u2192"},
                {"online_installer", "INSTALLATEUR EN LIGNE"},
                {"install_pipeline", "\u00c9TAPES D'INSTALLATION"},
                {"step0", "V\u00e9rification"},
                {"step1", "T\u00e9l\u00e9chargement"},
                {"step2", "Patch Discord"},
                {"step3", "Pr\u00eat"},
                {"github_source", "SOURCE GITHUB"},
                {"checking_build", "v\u00e9rification version..."},
                {"live_archive", "archive en direct"},
                {"hero_install", "Installer Skycord"},
                {"hero_update", "Mettre \u00e0 jour Skycord"},
                {"hero_sub", "T\u00e9l\u00e9charge tous les plugins, th\u00e8mes, polices et modules Skycord depuis GitHub."},
                {"pill_ready", "PR\u00caT"},
                {"pill_downloading", "T\u00c9L\u00c9CHARGEMENT"},
                {"pill_installing", "INSTALLATION"},
                {"pill_installed", "INSTALL\u00c9"},
                {"pill_failed", "\u00c9CHEC"},
                {"pill_uninstalling", "D\u00c9SINSTALLATION"},
                {"pill_restored", "RESTAUR\u00c9"},
                {"pill_error", "ERREUR"},
                {"card_discord", "CLIENT DISCORD"},
                {"card_source", "SOURCE PAQUET"},
                {"card_node", "MAJ AUTOMATIQUE"},
                {"source_val", "Suite compl\u00e8te GitHub"},
                {"source_meta_default", "Tous les plugins, th\u00e8mes et ressources"},
                {"source_meta_commit", "Dernier commit {0} (live)"},
                {"discord_patched", "Patch\u00e9 avec Skycord"},
                {"discord_ready", "Pr\u00eat \u00e0 patcher"},
                {"discord_missing", "Discord introuvable"},
                {"discord_missing_meta", "Installez et ouvrez Discord une fois"},
                {"node_ready", "Mise \u00e0 jour en arri\u00e8re-plan pr\u00eate"},
                {"node_standalone", "Mode autonome"},
                {"node_standalone_meta", "Fonctionne sans Node (optionnel)"},
                {"installed_plugins", "Install\u00e9s : {0} plugins"},
                {"local_plugins", "Fichiers locaux : {0} plugins"},
                {"not_installed", "Pas encore install\u00e9"},
                {"chk_preserve", "Garder ma config, dossiers MP et th\u00e8mes"},
                {"chk_icons", "Appliquer l'ic\u00f4ne Skycord"},
                {"chk_restart", "Red\u00e9marrer Discord automatiquement"},
                {"prog_ready", "Pr\u00eat \u00e0 t\u00e9l\u00e9charger et installer Skycord."},
                {"prog_connecting", "Connexion \u00e0 GitHub (loy-123/Skycord)..."},
                {"prog_dl_total", "T\u00e9l\u00e9chargement de Skycord... {0:F2} / {1:F2} Mo"},
                {"prog_dl", "T\u00e9l\u00e9chargement de Skycord... {0:F2} Mo"},
                {"prog_dl_done", "T\u00e9l\u00e9chargement termin\u00e9 ({0:F2} Mo)."},
                {"prog_prep", "Pr\u00e9paration de %APPDATA%\\skycord..."},
                {"prog_extract", "Extraction du c\u0153ur, plugins, th\u00e8mes et ressources..."},
                {"prog_extract_n", "Extraction des fichiers... ({0}/{1})"},
                {"prog_patch", "Patch du c\u0153ur {0}..."},
                {"prog_icons", "Application de l'ic\u00f4ne Skycord..."},
                {"prog_watcher", "Activation de la mise \u00e0 jour en arri\u00e8re-plan..."},
                {"prog_restart", "Red\u00e9marrage de {0}..."},
                {"prog_success", "Skycord install\u00e9 avec succ\u00e8s !"},
                {"prog_fail", "\u00c9chec de l'installation : {0}"},
                {"prog_uninst_start", "Arr\u00eat du watcher et restauration de Discord..."},
                {"prog_uninst_clean", "Nettoyage..."},
                {"prog_uninst_done", "Skycord d\u00e9sinstall\u00e9. Discord restaur\u00e9."},
                {"activity_log", "JOURNAL D'ACTIVIT\u00c9"},
                {"btn_discord_log", "Log Discord"},
                {"btn_copy", "Copier"},
                {"btn_copied", "Copi\u00e9 !"},
                {"btn_install", "Installer Skycord"},
                {"btn_install_all", "Tout installer"},
                {"btn_install_client", "Installer Skycord Client"},
                {"btn_update", "Mettre \u00e0 jour / R\u00e9installer"},
                {"btn_uninstall", "D\u00e9sinstaller"},
                {"btn_launch", "Lancer Discord"},
                {"btn_launch_client", "Lancer Skycord"},
                {"btn_folder", "Ouvrir dossier"},
                {"target_all", "Tout installer (Discord + Phoenix + Client)"},
                {"target_all_meta", "Discord + Phoenix + Skycord.exe"},
                {"target_client", "Skycord Client uniquement (Skycord.exe)"},
                {"target_client_installed", "Skycord.exe install\u00e9 (Phoenix-Proof)"},
                {"target_client_ready", "Application autonome WebView2 (Phoenix-Proof)"},
                {"prog_dl_client_total", "T\u00e9l\u00e9chargement de Skycord Client... {0:F1} / {1:F1} Mo"},
                {"prog_dl_client", "T\u00e9l\u00e9chargement de Skycord Client... {0:F1} Mo"},
                {"prog_client_shortcuts", "Installation de Skycord.exe et des raccourcis..."},
                {"uninst_title", "D\u00e9sinstaller Skycord"},
                {"uninst_confirm", "Retirer Skycord de {0} et restaurer les fichiers originaux de Discord ?\n\n(Votre config et vos dossiers MP dans %APPDATA%\\skycord seront conserv\u00e9s.)"},
                {"uninst_confirm_all", "D\u00e9sinstaller Skycord de TOUS les clients Discord et supprimer Skycord.exe ainsi que ses raccourcis ?"},
                {"uninst_confirm_client", "Supprimer uniquement Skycord Client (Skycord.exe) et ses raccourcis ?"},
                {"log_ready", "Installateur en ligne Skycord pr\u00eat (GitHub : {0}/{1} @ {2})."},
                {"log_detected", "D\u00e9tect\u00e9 : {0}."},
                {"log_no_discord", "ATTENTION : Discord n'a pas \u00e9t\u00e9 trouv\u00e9 dans %LOCALAPPDATA%\\Discord."},
                {"log_start", "D\u00e9marrage de l'installation en ligne pour {0} ({1})..."},
                {"log_success", "SUCC\u00c8S ! Ouvrez Discord et cliquez sur l'ic\u00f4ne Nuage pr\u00e8s de la Bo\u00eete."},
                {"log_success_all", "SUCC\u00c8S ! Tout install\u00e9 : Discord patch\u00e9 + Phoenix pr\u00eat + Skycord.exe sur le Bureau !"}
            };

            d["ru"] = new Dictionary<string, string>
            {
                {"gate_sub", "\u0412\u044b\u0431\u0435\u0440\u0438\u0442\u0435 \u044f\u0437\u044b\u043a \u043f\u0435\u0440\u0435\u0434 \u043f\u0440\u043e\u0434\u043e\u043b\u0436\u0435\u043d\u0438\u0435\u043c."},
                {"gate_hint", "\u041d\u0430\u0436\u043c\u0438\u0442\u0435 \u043d\u0430 \u044f\u0437\u044b\u043a \u0438 \u0437\u0430\u0442\u0435\u043c \u00ab\u041f\u0440\u043e\u0434\u043e\u043b\u0436\u0438\u0442\u044c\u00bb (\u0438\u043b\u0438 \u0434\u0432\u043e\u0439\u043d\u043e\u0439 \u043a\u043b\u0438\u043a)."},
                {"gate_continue", "\u041f\u0440\u043e\u0434\u043e\u043b\u0436\u0438\u0442\u044c  \u2192"},
                {"online_installer", "\u041e\u041d\u041b\u0410\u0419\u041d-\u0423\u0421\u0422\u0410\u041d\u041e\u0412\u0429\u0418\u041a"},
                {"install_pipeline", "\u042d\u0422\u0410\u041f\u042b \u0423\u0421\u0422\u0410\u041d\u041e\u0412\u041a\u0418"},
                {"step0", "\u041f\u0440\u043e\u0432\u0435\u0440\u043a\u0430"},
                {"step1", "\u0417\u0430\u0433\u0440\u0443\u0437\u043a\u0430"},
                {"step2", "\u041f\u0430\u0442\u0447 Discord"},
                {"step3", "\u0413\u043e\u0442\u043e\u0432\u043e"},
                {"github_source", "\u0418\u0421\u0422\u041e\u0427\u041d\u0418\u041a GITHUB"},
                {"checking_build", "\u043f\u0440\u043e\u0432\u0435\u0440\u043a\u0430 \u0432\u0435\u0440\u0441\u0438\u0438..."},
                {"live_archive", "\u043e\u043d\u043b\u0430\u0439\u043d-\u0430\u0440\u0445\u0438\u0432"},
                {"hero_install", "\u0423\u0441\u0442\u0430\u043d\u043e\u0432\u0438\u0442\u044c Skycord"},
                {"hero_update", "\u041e\u0431\u043d\u043e\u0432\u0438\u0442\u044c Skycord"},
                {"hero_sub", "\u0417\u0430\u0433\u0440\u0443\u0436\u0430\u0435\u0442 \u0432\u0441\u0435 \u043f\u043b\u0430\u0433\u0438\u043d\u044b, \u0442\u0435\u043c\u044b, \u0448\u0440\u0438\u0444\u0442\u044b \u0438 \u043c\u043e\u0434\u0443\u043b\u0438 Skycord \u043d\u0430\u043f\u0440\u044f\u043c\u0443\u044e \u0441 GitHub."},
                {"pill_ready", "\u0413\u041e\u0422\u041e\u0412"},
                {"pill_downloading", "\u0417\u0410\u0413\u0420\u0423\u0417\u041a\u0410"},
                {"pill_installing", "\u0423\u0421\u0422\u0410\u041d\u041e\u0412\u041a\u0410"},
                {"pill_installed", "\u0423\u0421\u0422\u0410\u041d\u041e\u0412\u041b\u0415\u041d"},
                {"pill_failed", "\u041e\u0428\u0418\u0411\u041a\u0410"},
                {"pill_uninstalling", "\u0423\u0414\u0410\u041b\u0415\u041d\u0418\u0415"},
                {"pill_restored", "\u0412\u041e\u0421\u0421\u0422\u0410\u041d\u041e\u0412\u041b\u0415\u041d"},
                {"pill_error", "\u041e\u0428\u0418\u0411\u041a\u0410"},
                {"card_discord", "\u041a\u041b\u0418\u0415\u041d\u0422 DISCORD"},
                {"card_source", "\u041f\u0410\u041a\u0415\u0422 \u041e\u041d\u041b\u0410\u0419\u041d"},
                {"card_node", "\u0410\u0412\u0422\u041e\u041e\u0411\u041d\u041e\u0412\u041b\u0415\u041d\u0418\u0415"},
                {"source_val", "\u041f\u043e\u043b\u043d\u044b\u0439 \u043f\u0430\u043a\u0435\u0442 GitHub"},
                {"source_meta_default", "\u0412\u0441\u0435 \u043f\u043b\u0430\u0433\u0438\u043d\u044b, \u0442\u0435\u043c\u044b \u0438 \u0440\u0435\u0441\u0443\u0440\u0441\u044b"},
                {"source_meta_commit", "\u041f\u043e\u0441\u043b\u0435\u0434\u043d\u0438\u0439 \u043a\u043e\u043c\u043c\u0438\u0442 {0} (live)"},
                {"discord_patched", "\u041f\u0440\u043e\u043f\u0430\u0442\u0447\u0435\u043d Skycord"},
                {"discord_ready", "\u0413\u043e\u0442\u043e\u0432 \u043a \u043f\u0430\u0442\u0447\u0443"},
                {"discord_missing", "Discord \u043d\u0435 \u043d\u0430\u0439\u0434\u0435\u043d"},
                {"discord_missing_meta", "\u0421\u043d\u0430\u0447\u0430\u043b\u0430 \u0443\u0441\u0442\u0430\u043d\u043e\u0432\u0438\u0442\u0435 \u0438 \u043e\u0442\u043a\u0440\u043e\u0439\u0442\u0435 Discord"},
                {"node_ready", "\u0424\u043e\u043d\u043e\u0432\u044b\u0439 \u0430\u043f\u0434\u0435\u0439\u0442\u0435\u0440 \u0433\u043e\u0442\u043e\u0432"},
                {"node_standalone", "\u0410\u0432\u0442\u043e\u043d\u043e\u043c\u043d\u044b\u0439 \u0440\u0435\u0436\u0438\u043c"},
                {"node_standalone_meta", "\u0420\u0430\u0431\u043e\u0442\u0430\u0435\u0442 \u0431\u0435\u0437 Node (\u043e\u043f\u0446\u0438\u043e\u043d\u0430\u043b\u044c\u043d\u043e)"},
                {"installed_plugins", "\u0423\u0441\u0442\u0430\u043d\u043e\u0432\u043b\u0435\u043d\u043e: {0} \u043f\u043b\u0430\u0433\u0438\u043d\u043e\u0432"},
                {"local_plugins", "\u041b\u043e\u043a\u0430\u043b\u044c\u043d\u044b\u0435 \u0444\u0430\u0439\u043b\u044b: {0}"},
                {"not_installed", "\u0415\u0449\u0451 \u043d\u0435 \u0443\u0441\u0442\u0430\u043d\u043e\u0432\u043b\u0435\u043d"},
                {"chk_preserve", "\u0421\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c \u043a\u043e\u043d\u0444\u0438\u0433, \u043f\u0430\u043f\u043a\u0438 \u041b\u0421 \u0438 \u0442\u0435\u043c\u044b"},
                {"chk_icons", "\u041f\u0440\u0438\u043c\u0435\u043d\u0438\u0442\u044c \u0438\u043a\u043e\u043d\u043a\u0443 Skycord"},
                {"chk_restart", "\u041f\u0435\u0440\u0435\u0437\u0430\u043f\u0443\u0441\u0442\u0438\u0442\u044c Discord"},
                {"prog_ready", "\u0413\u043e\u0442\u043e\u0432 \u043a \u0437\u0430\u0433\u0440\u0443\u0437\u043a\u0435 \u0438 \u0443\u0441\u0442\u0430\u043d\u043e\u0432\u043a\u0435 Skycord."},
                {"prog_connecting", "\u041f\u043e\u0434\u043a\u043b\u044e\u0447\u0435\u043d\u0438\u0435 \u043a GitHub (loy-123/Skycord)..."},
                {"prog_dl_total", "\u0417\u0430\u0433\u0440\u0443\u0437\u043a\u0430 Skycord... {0:F2} / {1:F2} \u041c\u0411"},
                {"prog_dl", "\u0417\u0430\u0433\u0440\u0443\u0437\u043a\u0430 Skycord... {0:F2} \u041c\u0411"},
                {"prog_dl_done", "\u0417\u0430\u0433\u0440\u0443\u0437\u043a\u0430 \u0437\u0430\u0432\u0435\u0440\u0448\u0435\u043d\u0430 ({0:F2} \u041c\u0411)."},
                {"prog_prep", "\u041f\u043e\u0434\u0433\u043e\u0442\u043e\u0432\u043a\u0430 %APPDATA%\\skycord..."},
                {"prog_extract", "\u0420\u0430\u0441\u043f\u0430\u043a\u043e\u0432\u043a\u0430 \u044f\u0434\u0440\u0430, \u043f\u043b\u0430\u0433\u0438\u043d\u043e\u0432, \u0442\u0435\u043c \u0438 \u0440\u0435\u0441\u0443\u0440\u0441\u043e\u0432..."},
                {"prog_extract_n", "\u0420\u0430\u0441\u043f\u0430\u043a\u043e\u0432\u043a\u0430 \u0444\u0430\u0439\u043b\u043e\u0432... ({0}/{1})"},
                {"prog_patch", "\u041f\u0430\u0442\u0447\u0438\u043d\u0433 \u044f\u0434\u0440\u0430 {0}..."},
                {"prog_icons", "\u041f\u0440\u0438\u043c\u0435\u043d\u0435\u043d\u0438\u0435 \u0438\u043a\u043e\u043d\u043a\u0438 Skycord..."},
                {"prog_watcher", "\u0417\u0430\u043f\u0443\u0441\u043a \u0444\u043e\u043d\u043e\u0432\u043e\u0433\u043e \u0430\u043f\u0434\u0435\u0439\u0442\u0435\u0440\u0430..."},
                {"prog_restart", "\u041f\u0435\u0440\u0435\u0437\u0430\u043f\u0443\u0441\u043a {0}..."},
                {"prog_success", "Skycord \u0443\u0441\u043f\u0435\u0448\u043d\u043e \u0443\u0441\u0442\u0430\u043d\u043e\u0432\u043b\u0435\u043d!"},
                {"prog_fail", "\u041e\u0448\u0438\u0431\u043a\u0430 \u0443\u0441\u0442\u0430\u043d\u043e\u0432\u043a\u0438: {0}"},
                {"prog_uninst_start", "\u041e\u0441\u0442\u0430\u043d\u043e\u0432\u043a\u0430 \u0430\u043f\u0434\u0435\u0439\u0442\u0435\u0440\u0430 \u0438 \u0432\u043e\u0441\u0441\u0442\u0430\u043d\u043e\u0432\u043b\u0435\u043d\u0438\u0435 Discord..."},
                {"prog_uninst_clean", "\u041e\u0447\u0438\u0441\u0442\u043a\u0430..."},
                {"prog_uninst_done", "Skycord \u0443\u0434\u0430\u043b\u0451\u043d. Discord \u0432\u043e\u0441\u0441\u0442\u0430\u043d\u043e\u0432\u043b\u0435\u043d."},
                {"activity_log", "\u0416\u0423\u0420\u041d\u0410\u041b \u0410\u041a\u0422\u0418\u0412\u041d\u041e\u0421\u0422\u0418"},
                {"btn_discord_log", "\u041b\u043e\u0433 Discord"},
                {"btn_copy", "\u041a\u043e\u043f\u0438\u0440\u043e\u0432\u0430\u0442\u044c"},
                {"btn_copied", "\u0421\u043a\u043e\u043f\u0438\u0440\u043e\u0432\u0430\u043d\u043e!"},
                {"btn_install", "\u0423\u0441\u0442\u0430\u043d\u043e\u0432\u0438\u0442\u044c Skycord"},
                {"btn_install_all", "\u0423\u0441\u0442\u0430\u043d\u043e\u0432\u0438\u0442\u044c \u0432\u0441\u0451"},
                {"btn_install_client", "\u0423\u0441\u0442\u0430\u043d\u043e\u0432\u0438\u0442\u044c Skycord Client"},
                {"btn_update", "\u041e\u0431\u043d\u043e\u0432\u0438\u0442\u044c / \u041f\u0435\u0440\u0435\u0443\u0441\u0442."},
                {"btn_uninstall", "\u0423\u0434\u0430\u043b\u0438\u0442\u044c"},
                {"btn_launch", "\u0417\u0430\u043f\u0443\u0441\u0442\u0438\u0442\u044c Discord"},
                {"btn_launch_client", "\u0417\u0430\u043f\u0443\u0441\u0442\u0438\u0442\u044c Skycord"},
                {"btn_folder", "\u041e\u0442\u043a\u0440\u044b\u0442\u044c \u043f\u0430\u043f\u043a\u0443"},
                {"target_all", "\u0412\u0441\u0451 (Discord + Phoenix + \u041a\u043b\u0438\u0435\u043d\u0442)"},
                {"target_all_meta", "Discord + Phoenix + Skycord.exe"},
                {"target_client", "\u0422\u043e\u043b\u044c\u043a\u043e Skycord Client (Skycord.exe)"},
                {"target_client_installed", "Skycord.exe \u0443\u0441\u0442\u0430\u043d\u043e\u0432\u043b\u0435\u043d (Phoenix-Proof)"},
                {"target_client_ready", "\u0410\u0432\u0442\u043e\u043d\u043e\u043c\u043d\u043e\u0435 \u043f\u0440\u0438\u043b\u043e\u0436\u0435\u043d\u0438\u0435 WebView2"},
                {"prog_dl_client_total", "\u0417\u0430\u0433\u0440\u0443\u0437\u043a\u0430 Skycord Client... {0:F1} / {1:F1} \u041c\u0411"},
                {"prog_dl_client", "\u0417\u0430\u0433\u0440\u0443\u0437\u043a\u0430 Skycord Client... {0:F1} \u041c\u0411"},
                {"prog_client_shortcuts", "\u0423\u0441\u0442\u0430\u043d\u043e\u0432\u043a\u0430 Skycord.exe \u0438 \u044f\u0440\u043b\u044b\u043a\u043e\u0432..."},
                {"uninst_title", "\u0423\u0434\u0430\u043b\u0438\u0442\u044c Skycord"},
                {"uninst_confirm", "\u0423\u0434\u0430\u043b\u0438\u0442\u044c Skycord \u0438\u0437 {0} \u0438 \u0432\u043e\u0441\u0441\u0442\u0430\u043d\u043e\u0432\u0438\u0442\u044c \u043e\u0440\u0438\u0433\u0438\u043d\u0430\u043b\u044c\u043d\u044b\u0435 \u0444\u0430\u0439\u043b\u044b Discord?\n\n(\u0412\u0430\u0448 \u043a\u043e\u043d\u0444\u0438\u0433 \u0438 \u043f\u0430\u043f\u043a\u0438 \u041b\u0421 \u0432 %APPDATA%\\skycord \u043e\u0441\u0442\u0430\u043d\u0443\u0442\u0441\u044f \u0432 \u0441\u043e\u0445\u0440\u0430\u043d\u043d\u043e\u0441\u0442\u0438.)"},
                {"uninst_confirm_all", "\u0423\u0434\u0430\u043b\u0438\u0442\u044c Skycord \u0438\u0437 \u0412\u0421\u0415\u0425 \u043a\u043b\u0438\u0435\u043d\u0442\u043e\u0432 Discord, \u0430 \u0442\u0430\u043a\u0436\u0435 Skycord.exe \u0438 \u044f\u0440\u043b\u044b\u043a\u0438?"},
                {"uninst_confirm_client", "\u0423\u0434\u0430\u043b\u0438\u0442\u044c \u0442\u043e\u043b\u044c\u043a\u043e Skycord Client (Skycord.exe) \u0438 \u044f\u0440\u043b\u044b\u043a\u0438?"},
                {"log_ready", "\u041e\u043d\u043b\u0430\u0439\u043d-\u0443\u0441\u0442\u0430\u043d\u043e\u0432\u0449\u0438\u043a Skycord \u0433\u043e\u0442\u043e\u0432 (GitHub: {0}/{1} @ {2})."},
                {"log_detected", "\u041e\u0431\u043d\u0430\u0440\u0443\u0436\u0435\u043d\u043e: {0}."},
                {"log_no_discord", "\u0412\u041d\u0418\u041c\u0410\u041d\u0418\u0415: Discord \u043d\u0435 \u043d\u0430\u0439\u0434\u0435\u043d \u0432 %LOCALAPPDATA%\\Discord."},
                {"log_start", "\u0417\u0430\u043f\u0443\u0441\u043a \u043e\u043d\u043b\u0430\u0439\u043d-\u0443\u0441\u0442\u0430\u043d\u043e\u0432\u043a\u0438 \u0434\u043b\u044f {0} ({1})..."},
                {"log_success", "\u0413\u041e\u0422\u041e\u0412\u041e! \u041e\u0442\u043a\u0440\u043e\u0439\u0442\u0435 Discord \u0438 \u043d\u0430\u0436\u043c\u0438\u0442\u0435 \u043d\u0430 \u0438\u043a\u043e\u043d\u043a\u0443 \u041e\u0431\u043b\u0430\u043a\u0430 \u0440\u044f\u0434\u043e\u043c \u0441\u043e \u0412\u0445\u043e\u0434\u044f\u0449\u0438\u043c\u0438."},
                {"log_success_all", "\u0413\u041e\u0422\u041e\u0412\u041e! \u0423\u0441\u0442\u0430\u043d\u043e\u0432\u043b\u0435\u043d\u043e \u0432\u0441\u0451: Discord \u043f\u0440\u043e\u043f\u0430\u0442\u0447\u0435\u043d + Phoenix \u0433\u043e\u0442\u043e\u0432 + Skycord.exe \u043d\u0430 \u0440\u0430\u0431\u043e\u0447\u0435\u043c \u0441\u0442\u043e\u043b\u0435!"}
            };

            return d;
        }

        private static string T(string key)
        {
            Dictionary<string, string> pack;
            string val;
            if (_i18n.TryGetValue(_lang, out pack) && pack.TryGetValue(key, out val)) return val;
            if (_i18n.TryGetValue("en", out pack) && pack.TryGetValue(key, out val)) return val;
            return key;
        }

        private static string TF(string key, params object[] args)
        {
            try { return string.Format(T(key), args); }
            catch { return T(key); }
        }

        private static string DetectDefaultLang()
        {
            try
            {
                string iso = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName.ToLowerInvariant();
                if (SUPPORTED_LANGS.Contains(iso)) return iso;
            }
            catch { }
            return "en";
        }

        [STAThread]
        public static void Main()
        {
            try
            {
                ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | (SecurityProtocolType)3072 | SecurityProtocolType.Tls11;
                ServicePointManager.Expect100Continue = false;
                _lang = DetectDefaultLang();
                var app = Application.Current ?? new Application();
                _win = BuildWindow();
                WireControls();
                StartStarfield();
                SelectLanguageCard(_lang);
                FetchLatestCommitAsync().ContinueWith(t => { });
                if (Application.Current == app && app.MainWindow != null && app.MainWindow != _win)
                    _win.ShowDialog();
                else
                    app.Run(_win);
            }
            catch (Exception ex)
            {
                MessageBox.Show("Skycord Installer encountered an error:\n\n" + ex.Message, "Skycord Installer", MessageBoxButton.OK, MessageBoxImage.Error);
            }
        }

        private static Window BuildWindow()
        {
            const string xaml = @"
<Window xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation'
        xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml'
        Title='Skycord Installer' Width='860' Height='580'
        WindowStartupLocation='CenterScreen' WindowStyle='None'
        AllowsTransparency='True' Background='Transparent' ResizeMode='NoResize'
        FontFamily='Segoe UI' SnapsToDevicePixels='True' UseLayoutRounding='True'
        TextOptions.TextFormattingMode='Display'>
  <Window.Resources>
    <Style x:Key='PrimaryBtn' TargetType='Button'>
      <Setter Property='Foreground' Value='#080C12'/>
      <Setter Property='Background'>
        <Setter.Value>
          <LinearGradientBrush StartPoint='0,0' EndPoint='1,1'>
            <GradientStop Color='#B4D2FA' Offset='0'/>
            <GradientStop Color='#8BB5EE' Offset='1'/>
          </LinearGradientBrush>
        </Setter.Value>
      </Setter>
      <Setter Property='Height' Value='38'/>
      <Setter Property='Padding' Value='22,0'/>
      <Setter Property='FontSize' Value='13'/>
      <Setter Property='FontWeight' Value='Bold'/>
      <Setter Property='Cursor' Value='Hand'/>
      <Setter Property='Template'>
        <Setter.Value>
          <ControlTemplate TargetType='Button'>
            <Border x:Name='bd' CornerRadius='9' Background='{TemplateBinding Background}' Padding='{TemplateBinding Padding}'>
              <Border.Effect><DropShadowEffect BlurRadius='18' ShadowDepth='0' Color='#8BB5EE' Opacity='0.32'/></Border.Effect>
              <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property='IsMouseOver' Value='True'>
                <Setter TargetName='bd' Property='Opacity' Value='0.94'/>
                <Setter TargetName='bd' Property='Background' Value='#C6DFFE'/>
              </Trigger>
              <Trigger Property='IsPressed' Value='True'>
                <Setter TargetName='bd' Property='Background' Value='#7EA9E3'/>
              </Trigger>
              <Trigger Property='IsEnabled' Value='False'>
                <Setter Property='Opacity' Value='0.42'/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <Style x:Key='GhostBtn' TargetType='Button'>
      <Setter Property='Foreground' Value='#C2CBD8'/>
      <Setter Property='Background' Value='#141923'/>
      <Setter Property='BorderBrush' Value='#242D3E'/>
      <Setter Property='Height' Value='38'/>
      <Setter Property='Padding' Value='15,0'/>
      <Setter Property='FontSize' Value='12.5'/>
      <Setter Property='FontWeight' Value='SemiBold'/>
      <Setter Property='Cursor' Value='Hand'/>
      <Setter Property='Template'>
        <Setter.Value>
          <ControlTemplate TargetType='Button'>
            <Border x:Name='bd' CornerRadius='9' Background='{TemplateBinding Background}' BorderBrush='{TemplateBinding BorderBrush}' BorderThickness='1' Padding='{TemplateBinding Padding}'>
              <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property='IsMouseOver' Value='True'>
                <Setter TargetName='bd' Property='Background' Value='#1B2230'/>
                <Setter TargetName='bd' Property='BorderBrush' Value='#384660'/>
                <Setter Property='Foreground' Value='#FFFFFF'/>
              </Trigger>
              <Trigger Property='IsEnabled' Value='False'><Setter Property='Opacity' Value='0.4'/></Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <Style x:Key='DangerBtn' TargetType='Button' BasedOn='{StaticResource GhostBtn}'>
      <Setter Property='Foreground' Value='#D9939B'/>
      <Setter Property='Template'>
        <Setter.Value>
          <ControlTemplate TargetType='Button'>
            <Border x:Name='bd' CornerRadius='9' Background='{TemplateBinding Background}' BorderBrush='{TemplateBinding BorderBrush}' BorderThickness='1' Padding='{TemplateBinding Padding}'>
              <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property='IsMouseOver' Value='True'>
                <Setter TargetName='bd' Property='Background' Value='#29161A'/>
                <Setter TargetName='bd' Property='BorderBrush' Value='#66323B'/>
                <Setter Property='Foreground' Value='#FF9BA4'/>
              </Trigger>
              <Trigger Property='IsEnabled' Value='False'><Setter Property='Opacity' Value='0.4'/></Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <Style x:Key='MiniBtn' TargetType='Button'>
      <Setter Property='Foreground' Value='#8F9BAE'/>
      <Setter Property='Background' Value='#121620'/>
      <Setter Property='BorderBrush' Value='#202838'/>
      <Setter Property='Height' Value='24'/>
      <Setter Property='Padding' Value='10,0'/>
      <Setter Property='FontSize' Value='11'/>
      <Setter Property='FontWeight' Value='SemiBold'/>
      <Setter Property='Cursor' Value='Hand'/>
      <Setter Property='Template'>
        <Setter.Value>
          <ControlTemplate TargetType='Button'>
            <Border x:Name='bd' CornerRadius='6' Background='{TemplateBinding Background}' BorderBrush='{TemplateBinding BorderBrush}' BorderThickness='1' Padding='{TemplateBinding Padding}'>
              <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property='IsMouseOver' Value='True'>
                <Setter TargetName='bd' Property='Background' Value='#1A2130'/>
                <Setter TargetName='bd' Property='BorderBrush' Value='#34425B'/>
                <Setter Property='Foreground' Value='#F0F4FA'/>
              </Trigger>
              <Trigger Property='IsEnabled' Value='False'><Setter Property='Opacity' Value='0.4'/></Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <Style x:Key='WinBtn' TargetType='Button'>
      <Setter Property='Foreground' Value='#7D8799'/>
      <Setter Property='Background' Value='Transparent'/>
      <Setter Property='Width' Value='30'/>
      <Setter Property='Height' Value='28'/>
      <Setter Property='FontSize' Value='13'/>
      <Setter Property='Cursor' Value='Hand'/>
      <Setter Property='Template'>
        <Setter.Value>
          <ControlTemplate TargetType='Button'>
            <Border x:Name='bd' CornerRadius='7' Background='{TemplateBinding Background}' BorderBrush='#1D2432' BorderThickness='1'>
              <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property='IsMouseOver' Value='True'>
                <Setter TargetName='bd' Property='Background' Value='#1B212F'/>
                <Setter Property='Foreground' Value='#FFFFFF'/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <Style x:Key='WinCloseBtn' TargetType='Button' BasedOn='{StaticResource WinBtn}'>
      <Setter Property='Template'>
        <Setter.Value>
          <ControlTemplate TargetType='Button'>
            <Border x:Name='bd' CornerRadius='7' Background='{TemplateBinding Background}' BorderBrush='#1D2432' BorderThickness='1'>
              <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property='IsMouseOver' Value='True'>
                <Setter TargetName='bd' Property='Background' Value='#2E171B'/>
                <Setter TargetName='bd' Property='BorderBrush' Value='#642E38'/>
                <Setter Property='Foreground' Value='#FF949E'/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <Style x:Key='SkyCheck' TargetType='CheckBox'>
      <Setter Property='Foreground' Value='#B2BCCB'/>
      <Setter Property='FontSize' Value='11.5'/>
      <Setter Property='Cursor' Value='Hand'/>
      <Setter Property='VerticalContentAlignment' Value='Center'/>
      <Setter Property='Template'>
        <Setter.Value>
          <ControlTemplate TargetType='CheckBox'>
            <StackPanel Orientation='Horizontal' VerticalAlignment='Center'>
              <Border x:Name='box' Width='16' Height='16' CornerRadius='4' Background='#131823' BorderBrush='#2C3649' BorderThickness='1' VerticalAlignment='Center'>
                <Path x:Name='chk' Data='M3,8 L6.5,11.5 L13,4.5' Stroke='#080C12' StrokeThickness='2.1' StrokeStartLineCap='Round' StrokeEndLineCap='Round' StrokeLineJoin='Round' Visibility='Collapsed'/>
              </Border>
              <ContentPresenter Margin='7,0,0,0' VerticalAlignment='Center'/>
            </StackPanel>
            <ControlTemplate.Triggers>
              <Trigger Property='IsChecked' Value='True'>
                <Setter TargetName='box' Property='Background' Value='#9DBFEA'/>
                <Setter TargetName='box' Property='BorderBrush' Value='#9DBFEA'/>
                <Setter TargetName='chk' Property='Visibility' Value='Visible'/>
                <Setter Property='Foreground' Value='#E5ECF6'/>
              </Trigger>
              <Trigger Property='IsMouseOver' Value='True'>
                <Setter TargetName='box' Property='BorderBrush' Value='#6C8EC2'/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <!-- Sleek Dark Glass ComboBox -->
    <Style x:Key='SkyComboItem' TargetType='ComboBoxItem'>
      <Setter Property='Foreground' Value='#C8D3E3'/>
      <Setter Property='Background' Value='Transparent'/>
      <Setter Property='Padding' Value='10,6'/>
      <Setter Property='FontSize' Value='11.5'/>
      <Setter Property='Cursor' Value='Hand'/>
      <Setter Property='Template'>
        <Setter.Value>
          <ControlTemplate TargetType='ComboBoxItem'>
            <Border x:Name='bd' Background='{TemplateBinding Background}' CornerRadius='6' Padding='{TemplateBinding Padding}' Margin='2,1'>
              <ContentPresenter VerticalAlignment='Center'/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property='IsHighlighted' Value='True'>
                <Setter TargetName='bd' Property='Background' Value='#1C2638'/>
                <Setter Property='Foreground' Value='#FFFFFF'/>
              </Trigger>
              <Trigger Property='IsSelected' Value='True'>
                <Setter TargetName='bd' Property='Background' Value='#172438'/>
                <Setter Property='Foreground' Value='#9DBFEA'/>
                <Setter Property='FontWeight' Value='SemiBold'/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <Style x:Key='SkyCombo' TargetType='ComboBox'>
      <Setter Property='Foreground' Value='#EEF3FA'/>
      <Setter Property='Background' Value='#121824'/>
      <Setter Property='BorderBrush' Value='#243045'/>
      <Setter Property='Height' Value='26'/>
      <Setter Property='FontSize' Value='11.5'/>
      <Setter Property='FontWeight' Value='SemiBold'/>
      <Setter Property='Cursor' Value='Hand'/>
      <Setter Property='ItemContainerStyle' Value='{StaticResource SkyComboItem}'/>
      <Setter Property='Template'>
        <Setter.Value>
          <ControlTemplate TargetType='ComboBox'>
            <Grid>
              <ToggleButton x:Name='ToggleBtn' Focusable='False'
                            IsChecked='{Binding Path=IsDropDownOpen, Mode=TwoWay, RelativeSource={RelativeSource TemplatedParent}}'
                            ClickMode='Press' Cursor='Hand'>
                <ToggleButton.Template>
                  <ControlTemplate TargetType='ToggleButton'>
                    <Border x:Name='bd' CornerRadius='6' Background='#121824' BorderBrush='#243045' BorderThickness='1'>
                      <Grid>
                        <Grid.ColumnDefinitions>
                          <ColumnDefinition Width='*'/>
                          <ColumnDefinition Width='22'/>
                        </Grid.ColumnDefinitions>
                        <Path Grid.Column='1' Data='M0,0 L4,4 L8,0' Stroke='#7F91AD' StrokeThickness='1.5'
                              StrokeStartLineCap='Round' StrokeEndLineCap='Round' StrokeLineJoin='Round'
                              HorizontalAlignment='Center' VerticalAlignment='Center'/>
                      </Grid>
                    </Border>
                    <ControlTemplate.Triggers>
                      <Trigger Property='IsMouseOver' Value='True'>
                        <Setter TargetName='bd' Property='Background' Value='#182030'/>
                        <Setter TargetName='bd' Property='BorderBrush' Value='#384B6B'/>
                      </Trigger>
                    </ControlTemplate.Triggers>
                  </ControlTemplate>
                </ToggleButton.Template>
              </ToggleButton>
              <ContentPresenter IsHitTestVisible='False' Content='{TemplateBinding SelectionBoxItem}'
                                ContentTemplate='{TemplateBinding SelectionBoxItemTemplate}'
                                Margin='8,0,24,0' VerticalAlignment='Center' HorizontalAlignment='Left'/>
              <Popup x:Name='PART_Popup' Placement='Bottom' IsOpen='{TemplateBinding IsDropDownOpen}'
                     AllowsTransparency='True' Focusable='False' PopupAnimation='Fade'>
                <Border Margin='0,4,0,0' MinWidth='{TemplateBinding ActualWidth}' MaxHeight='180'
                        CornerRadius='8' Background='#0D121C' BorderBrush='#26334A' BorderThickness='1' Padding='2'>
                  <Border.Effect><DropShadowEffect BlurRadius='14' ShadowDepth='2' Opacity='0.55' Color='#000000'/></Border.Effect>
                  <ScrollViewer VerticalScrollBarVisibility='Auto'>
                    <StackPanel IsItemsHost='True' KeyboardNavigation.DirectionalNavigation='Contained'/>
                  </ScrollViewer>
                </Border>
              </Popup>
            </Grid>
            <ControlTemplate.Triggers>
              <Trigger Property='IsEnabled' Value='False'>
                <Setter Property='Opacity' Value='0.6'/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <!-- Sleek Dark Slim ScrollBar -->
    <Style TargetType='ScrollBar'>
      <Setter Property='Background' Value='Transparent'/>
      <Setter Property='Width' Value='7'/>
      <Setter Property='MinWidth' Value='7'/>
      <Setter Property='Template'>
        <Setter.Value>
          <ControlTemplate TargetType='ScrollBar'>
            <Grid Background='Transparent' Margin='1,4,2,4'>
              <Track x:Name='PART_Track' IsDirectionReversed='True'>
                <Track.Thumb>
                  <Thumb Cursor='Hand'>
                    <Thumb.Template>
                      <ControlTemplate TargetType='Thumb'>
                        <Border x:Name='thumbBd' CornerRadius='3.5' Background='#222B3C'/>
                        <ControlTemplate.Triggers>
                          <Trigger Property='IsMouseOver' Value='True'>
                            <Setter TargetName='thumbBd' Property='Background' Value='#394A68'/>
                          </Trigger>
                          <Trigger Property='IsDragging' Value='True'>
                            <Setter TargetName='thumbBd' Property='Background' Value='#5874A3'/>
                          </Trigger>
                        </ControlTemplate.Triggers>
                      </ControlTemplate>
                    </Thumb.Template>
                  </Thumb>
                </Track.Thumb>
              </Track>
            </Grid>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
  </Window.Resources>

  <Border Margin='14' CornerRadius='15' BorderBrush='#222A39' BorderThickness='1'>
    <Border.Background>
      <LinearGradientBrush StartPoint='0,0' EndPoint='1,1'>
        <GradientStop Color='#090B10' Offset='0'/>
        <GradientStop Color='#0C1018' Offset='0.55'/>
        <GradientStop Color='#0A0D14' Offset='1'/>
      </LinearGradientBrush>
    </Border.Background>
    <Border.Effect>
      <DropShadowEffect BlurRadius='24' ShadowDepth='0' Opacity='0.65' Color='#000000'/>
    </Border.Effect>

    <Grid ClipToBounds='True'>
      <!-- Ambient top-left celestial glow -->
      <Ellipse Width='380' Height='380' HorizontalAlignment='Left' VerticalAlignment='Top' Margin='-140,-150,0,0' IsHitTestVisible='False' Opacity='0.14'>
        <Ellipse.Fill>
          <RadialGradientBrush>
            <GradientStop Color='#9DBFEA' Offset='0'/>
            <GradientStop Color='Transparent' Offset='1'/>
          </RadialGradientBrush>
        </Ellipse.Fill>
      </Ellipse>
      <Ellipse Width='320' Height='320' HorizontalAlignment='Right' VerticalAlignment='Bottom' Margin='0,0,-120,-140' IsHitTestVisible='False' Opacity='0.09'>
        <Ellipse.Fill>
          <RadialGradientBrush>
            <GradientStop Color='#6F9CE2' Offset='0'/>
            <GradientStop Color='Transparent' Offset='1'/>
          </RadialGradientBrush>
        </Ellipse.Fill>
      </Ellipse>

      <!-- Subtle starlight layer -->
      <Canvas x:Name='StarsCanvas' IsHitTestVisible='False' ClipToBounds='True'/>

      <!-- ==================== STARTUP LANGUAGE SELECTION GATE ==================== -->
      <Grid x:Name='LangView' Visibility='Visible'>
        <Grid.RowDefinitions>
          <RowDefinition Height='Auto'/>
          <RowDefinition Height='*'/>
        </Grid.RowDefinitions>

        <!-- Drag Header -->
        <Grid x:Name='LangTopDrag' Grid.Row='0' Height='48' Background='Transparent' Margin='20,10,16,0'>
          <StackPanel Orientation='Horizontal' HorizontalAlignment='Left' VerticalAlignment='Center'>
            <Border CornerRadius='999' Background='#101826' BorderBrush='#22314A' BorderThickness='1' Padding='10,3'>
              <TextBlock x:Name='LangGatePill' Text='ONLINE INSTALLER' FontSize='9.5' FontWeight='Bold' Foreground='#8FB5E8'/>
            </Border>
          </StackPanel>
          <StackPanel Orientation='Horizontal' HorizontalAlignment='Right' VerticalAlignment='Center'>
            <Button x:Name='LangMinBtn' Style='{StaticResource WinBtn}' Content='&#x2014;' Margin='0,0,6,0' ToolTip='Minimize'/>
            <Button x:Name='LangCloseBtn' Style='{StaticResource WinCloseBtn}' Content='&#x2715;' ToolTip='Close'/>
          </StackPanel>
        </Grid>

        <!-- Centered Language Picker Card -->
        <StackPanel Grid.Row='1' HorizontalAlignment='Center' VerticalAlignment='Center' Width='610' Margin='0,-18,0,0'>
          <Border Width='56' Height='56' CornerRadius='15' Background='#111825' BorderBrush='#283956' BorderThickness='1' HorizontalAlignment='Center'>
            <Border.Effect><DropShadowEffect BlurRadius='22' ShadowDepth='0' Color='#8BB5EE' Opacity='0.28'/></Border.Effect>
            <Grid>
              <Image x:Name='LangLogo' Width='36' Height='36' Stretch='Uniform' RenderOptions.BitmapScalingMode='HighQuality' Visibility='Collapsed'/>
              <Border x:Name='LangFallback' Width='22' Height='22' CornerRadius='6' Background='#9DBFEA'/>
            </Grid>
          </Border>

          <TextBlock HorizontalAlignment='Center' FontSize='26' FontWeight='Bold' Margin='0,14,0,0'>
            <Run Text='SKY' Foreground='#F4F7FC'/><Run Text='CORD' Foreground='#9DBFEA'/>
          </TextBlock>
          <TextBlock x:Name='LangSubtitle' Text='Select your preferred language before continuing.' FontSize='13' Foreground='#8A97AD' HorizontalAlignment='Center' Margin='0,6,0,22'/>

          <!-- 3x2 Language Cards Grid -->
          <UniformGrid Columns='3' Rows='2' HorizontalAlignment='Stretch'>
            <Border x:Name='LangCard_en' Tag='en' Margin='6' CornerRadius='11' Background='#0E131E' BorderBrush='#1E283A' BorderThickness='1.2' Padding='13,12' Cursor='Hand'>
              <Grid>
                <Grid.ColumnDefinitions><ColumnDefinition Width='Auto'/><ColumnDefinition Width='*'/><ColumnDefinition Width='Auto'/></Grid.ColumnDefinitions>
                <Border x:Name='LangBadge_en' Width='34' Height='34' CornerRadius='8' Background='#151F31' BorderBrush='#253550' BorderThickness='1'>
                  <TextBlock Text='EN' FontSize='11.5' FontWeight='Bold' Foreground='#9DBFEA' HorizontalAlignment='Center' VerticalAlignment='Center' FontFamily='Consolas'/>
                </Border>
                <StackPanel Grid.Column='1' Margin='11,0,0,0' VerticalAlignment='Center'>
                  <TextBlock Text='English' FontSize='13.5' FontWeight='SemiBold' Foreground='#EEF3FA'/>
                  <TextBlock Text='International' FontSize='10.5' Foreground='#6F7E96' Margin='0,1,0,0'/>
                </StackPanel>
                <TextBlock x:Name='LangChk_en' Grid.Column='2' Text='&#x2713;' FontSize='14' FontWeight='Bold' Foreground='#9DBFEA' VerticalAlignment='Center' Visibility='Collapsed'/>
              </Grid>
            </Border>

            <Border x:Name='LangCard_pl' Tag='pl' Margin='6' CornerRadius='11' Background='#0E131E' BorderBrush='#1E283A' BorderThickness='1.2' Padding='13,12' Cursor='Hand'>
              <Grid>
                <Grid.ColumnDefinitions><ColumnDefinition Width='Auto'/><ColumnDefinition Width='*'/><ColumnDefinition Width='Auto'/></Grid.ColumnDefinitions>
                <Border x:Name='LangBadge_pl' Width='34' Height='34' CornerRadius='8' Background='#151F31' BorderBrush='#253550' BorderThickness='1'>
                  <TextBlock Text='PL' FontSize='11.5' FontWeight='Bold' Foreground='#9DBFEA' HorizontalAlignment='Center' VerticalAlignment='Center' FontFamily='Consolas'/>
                </Border>
                <StackPanel Grid.Column='1' Margin='11,0,0,0' VerticalAlignment='Center'>
                  <TextBlock Text='Polski' FontSize='13.5' FontWeight='SemiBold' Foreground='#EEF3FA'/>
                  <TextBlock Text='Polska' FontSize='10.5' Foreground='#6F7E96' Margin='0,1,0,0'/>
                </StackPanel>
                <TextBlock x:Name='LangChk_pl' Grid.Column='2' Text='&#x2713;' FontSize='14' FontWeight='Bold' Foreground='#9DBFEA' VerticalAlignment='Center' Visibility='Collapsed'/>
              </Grid>
            </Border>

            <Border x:Name='LangCard_de' Tag='de' Margin='6' CornerRadius='11' Background='#0E131E' BorderBrush='#1E283A' BorderThickness='1.2' Padding='13,12' Cursor='Hand'>
              <Grid>
                <Grid.ColumnDefinitions><ColumnDefinition Width='Auto'/><ColumnDefinition Width='*'/><ColumnDefinition Width='Auto'/></Grid.ColumnDefinitions>
                <Border x:Name='LangBadge_de' Width='34' Height='34' CornerRadius='8' Background='#151F31' BorderBrush='#253550' BorderThickness='1'>
                  <TextBlock Text='DE' FontSize='11.5' FontWeight='Bold' Foreground='#9DBFEA' HorizontalAlignment='Center' VerticalAlignment='Center' FontFamily='Consolas'/>
                </Border>
                <StackPanel Grid.Column='1' Margin='11,0,0,0' VerticalAlignment='Center'>
                  <TextBlock Text='Deutsch' FontSize='13.5' FontWeight='SemiBold' Foreground='#EEF3FA'/>
                  <TextBlock Text='Deutschland' FontSize='10.5' Foreground='#6F7E96' Margin='0,1,0,0'/>
                </StackPanel>
                <TextBlock x:Name='LangChk_de' Grid.Column='2' Text='&#x2713;' FontSize='14' FontWeight='Bold' Foreground='#9DBFEA' VerticalAlignment='Center' Visibility='Collapsed'/>
              </Grid>
            </Border>

            <Border x:Name='LangCard_es' Tag='es' Margin='6' CornerRadius='11' Background='#0E131E' BorderBrush='#1E283A' BorderThickness='1.2' Padding='13,12' Cursor='Hand'>
              <Grid>
                <Grid.ColumnDefinitions><ColumnDefinition Width='Auto'/><ColumnDefinition Width='*'/><ColumnDefinition Width='Auto'/></Grid.ColumnDefinitions>
                <Border x:Name='LangBadge_es' Width='34' Height='34' CornerRadius='8' Background='#151F31' BorderBrush='#253550' BorderThickness='1'>
                  <TextBlock Text='ES' FontSize='11.5' FontWeight='Bold' Foreground='#9DBFEA' HorizontalAlignment='Center' VerticalAlignment='Center' FontFamily='Consolas'/>
                </Border>
                <StackPanel Grid.Column='1' Margin='11,0,0,0' VerticalAlignment='Center'>
                  <TextBlock Text='Espa&#x00F1;ol' FontSize='13.5' FontWeight='SemiBold' Foreground='#EEF3FA'/>
                  <TextBlock Text='Espa&#x00F1;a / LatAm' FontSize='10.5' Foreground='#6F7E96' Margin='0,1,0,0'/>
                </StackPanel>
                <TextBlock x:Name='LangChk_es' Grid.Column='2' Text='&#x2713;' FontSize='14' FontWeight='Bold' Foreground='#9DBFEA' VerticalAlignment='Center' Visibility='Collapsed'/>
              </Grid>
            </Border>

            <Border x:Name='LangCard_fr' Tag='fr' Margin='6' CornerRadius='11' Background='#0E131E' BorderBrush='#1E283A' BorderThickness='1.2' Padding='13,12' Cursor='Hand'>
              <Grid>
                <Grid.ColumnDefinitions><ColumnDefinition Width='Auto'/><ColumnDefinition Width='*'/><ColumnDefinition Width='Auto'/></Grid.ColumnDefinitions>
                <Border x:Name='LangBadge_fr' Width='34' Height='34' CornerRadius='8' Background='#151F31' BorderBrush='#253550' BorderThickness='1'>
                  <TextBlock Text='FR' FontSize='11.5' FontWeight='Bold' Foreground='#9DBFEA' HorizontalAlignment='Center' VerticalAlignment='Center' FontFamily='Consolas'/>
                </Border>
                <StackPanel Grid.Column='1' Margin='11,0,0,0' VerticalAlignment='Center'>
                  <TextBlock Text='Fran&#x00E7;ais' FontSize='13.5' FontWeight='SemiBold' Foreground='#EEF3FA'/>
                  <TextBlock Text='France' FontSize='10.5' Foreground='#6F7E96' Margin='0,1,0,0'/>
                </StackPanel>
                <TextBlock x:Name='LangChk_fr' Grid.Column='2' Text='&#x2713;' FontSize='14' FontWeight='Bold' Foreground='#9DBFEA' VerticalAlignment='Center' Visibility='Collapsed'/>
              </Grid>
            </Border>

            <Border x:Name='LangCard_ru' Tag='ru' Margin='6' CornerRadius='11' Background='#0E131E' BorderBrush='#1E283A' BorderThickness='1.2' Padding='13,12' Cursor='Hand'>
              <Grid>
                <Grid.ColumnDefinitions><ColumnDefinition Width='Auto'/><ColumnDefinition Width='*'/><ColumnDefinition Width='Auto'/></Grid.ColumnDefinitions>
                <Border x:Name='LangBadge_ru' Width='34' Height='34' CornerRadius='8' Background='#151F31' BorderBrush='#253550' BorderThickness='1'>
                  <TextBlock Text='RU' FontSize='11.5' FontWeight='Bold' Foreground='#9DBFEA' HorizontalAlignment='Center' VerticalAlignment='Center' FontFamily='Consolas'/>
                </Border>
                <StackPanel Grid.Column='1' Margin='11,0,0,0' VerticalAlignment='Center'>
                  <TextBlock Text='&#x0420;&#x0443;&#x0441;&#x0441;&#x043A;&#x0438;&#x0439;' FontSize='13.5' FontWeight='SemiBold' Foreground='#EEF3FA'/>
                  <TextBlock Text='&#x0420;&#x043E;&#x0441;&#x0441;&#x0438;&#x044F;' FontSize='10.5' Foreground='#6F7E96' Margin='0,1,0,0'/>
                </StackPanel>
                <TextBlock x:Name='LangChk_ru' Grid.Column='2' Text='&#x2713;' FontSize='14' FontWeight='Bold' Foreground='#9DBFEA' VerticalAlignment='Center' Visibility='Collapsed'/>
              </Grid>
            </Border>
          </UniformGrid>

          <Button x:Name='LangContinueBtn' Style='{StaticResource PrimaryBtn}' Content='Continue  &#x2192;' Width='220' Height='42' FontSize='13.5' HorizontalAlignment='Center' Margin='0,22,0,0'/>
          <TextBlock x:Name='LangHint' Text='Click a language to preview, then press Continue (or double-click).' FontSize='11' Foreground='#56647B' HorizontalAlignment='Center' Margin='0,11,0,0'/>
        </StackPanel>
      </Grid>

      <!-- ==================== MAIN INSTALLER VIEW (HIDDEN UNTIL LANGUAGE CHOSEN) ==================== -->
      <Grid x:Name='MainView' Visibility='Collapsed'>
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width='214'/>
          <ColumnDefinition Width='*'/>
        </Grid.ColumnDefinitions>

        <!-- LEFT SIDEBAR -->
        <Border x:Name='SidebarDrag' Grid.Column='0' Background='#080A0F' BorderBrush='#181F2C' BorderThickness='0,0,1,0' CornerRadius='14,0,0,14'>
          <DockPanel Margin='18,20,16,18'>
            <!-- Brand Header -->
            <StackPanel DockPanel.Dock='Top'>
              <StackPanel Orientation='Horizontal' VerticalAlignment='Center'>
                <Border Width='34' Height='34' CornerRadius='9' Background='#121824' BorderBrush='#243045' BorderThickness='1'>
                  <Grid>
                    <Image x:Name='BrandLogo' Width='24' Height='24' Stretch='Uniform' RenderOptions.BitmapScalingMode='HighQuality' Visibility='Collapsed'/>
                    <Border x:Name='BrandFallback' Width='14' Height='14' CornerRadius='4' Background='#9DBFEA'/>
                  </Grid>
                </Border>
                <StackPanel Margin='10,0,0,0' VerticalAlignment='Center'>
                  <TextBlock FontSize='17' FontWeight='Bold' LineHeight='18'>
                    <Run Text='SKY' Foreground='#F3F6FB'/><Run Text='CORD' Foreground='#9DBFEA'/>
                  </TextBlock>
                  <TextBlock x:Name='SideSub' Text='ONLINE INSTALLER' FontSize='9.5' FontWeight='SemiBold' Foreground='#5E6B80' Margin='0,1,0,0'/>
                </StackPanel>
              </StackPanel>

              <Border Height='1' Background='#151B27' Margin='0,18,0,16'/>

              <TextBlock x:Name='SidePipelineTitle' Text='INSTALL PIPELINE' Foreground='#4F5A6E' FontSize='10' FontWeight='Bold' Margin='4,0,0,10'/>

              <!-- 4 Pipeline Steps -->
              <Border x:Name='StepCard0' CornerRadius='8' Padding='10,8' Margin='0,0,0,5' Background='#131B28' BorderBrush='#25354E' BorderThickness='1'>
                <Grid>
                  <Grid.ColumnDefinitions><ColumnDefinition Width='Auto'/><ColumnDefinition Width='*'/><ColumnDefinition Width='Auto'/></Grid.ColumnDefinitions>
                  <Ellipse x:Name='StepDot0' Width='8' Height='8' Fill='#9DBFEA' VerticalAlignment='Center'/>
                  <TextBlock x:Name='StepLbl0' Grid.Column='1' Margin='10,0,0,0' Text='System Check' Foreground='#E9F1FC' FontSize='12' FontWeight='SemiBold' VerticalAlignment='Center'/>
                  <TextBlock x:Name='StepNum0' Grid.Column='2' Text='01' Foreground='#6F8BB5' FontSize='10' FontFamily='Consolas' VerticalAlignment='Center'/>
                </Grid>
              </Border>

              <Border x:Name='StepCard1' CornerRadius='8' Padding='10,8' Margin='0,0,0,5' Background='Transparent' BorderBrush='Transparent' BorderThickness='1'>
                <Grid>
                  <Grid.ColumnDefinitions><ColumnDefinition Width='Auto'/><ColumnDefinition Width='*'/><ColumnDefinition Width='Auto'/></Grid.ColumnDefinitions>
                  <Ellipse x:Name='StepDot1' Width='8' Height='8' Fill='#30394A' VerticalAlignment='Center'/>
                  <TextBlock x:Name='StepLbl1' Grid.Column='1' Margin='10,0,0,0' Text='Download Files' Foreground='#69758A' FontSize='12' FontWeight='SemiBold' VerticalAlignment='Center'/>
                  <TextBlock x:Name='StepNum1' Grid.Column='2' Text='02' Foreground='#3F4A5C' FontSize='10' FontFamily='Consolas' VerticalAlignment='Center'/>
                </Grid>
              </Border>

              <Border x:Name='StepCard2' CornerRadius='8' Padding='10,8' Margin='0,0,0,5' Background='Transparent' BorderBrush='Transparent' BorderThickness='1'>
                <Grid>
                  <Grid.ColumnDefinitions><ColumnDefinition Width='Auto'/><ColumnDefinition Width='*'/><ColumnDefinition Width='Auto'/></Grid.ColumnDefinitions>
                  <Ellipse x:Name='StepDot2' Width='8' Height='8' Fill='#30394A' VerticalAlignment='Center'/>
                  <TextBlock x:Name='StepLbl2' Grid.Column='1' Margin='10,0,0,0' Text='Patch Discord' Foreground='#69758A' FontSize='12' FontWeight='SemiBold' VerticalAlignment='Center'/>
                  <TextBlock x:Name='StepNum2' Grid.Column='2' Text='03' Foreground='#3F4A5C' FontSize='10' FontFamily='Consolas' VerticalAlignment='Center'/>
                </Grid>
              </Border>

              <Border x:Name='StepCard3' CornerRadius='8' Padding='10,8' Background='Transparent' BorderBrush='Transparent' BorderThickness='1'>
                <Grid>
                  <Grid.ColumnDefinitions><ColumnDefinition Width='Auto'/><ColumnDefinition Width='*'/><ColumnDefinition Width='Auto'/></Grid.ColumnDefinitions>
                  <Ellipse x:Name='StepDot3' Width='8' Height='8' Fill='#30394A' VerticalAlignment='Center'/>
                  <TextBlock x:Name='StepLbl3' Grid.Column='1' Margin='10,0,0,0' Text='Ready' Foreground='#69758A' FontSize='12' FontWeight='SemiBold' VerticalAlignment='Center'/>
                  <TextBlock x:Name='StepNum3' Grid.Column='2' Text='04' Foreground='#3F4A5C' FontSize='10' FontFamily='Consolas' VerticalAlignment='Center'/>
                </Grid>
              </Border>
            </StackPanel>

            <!-- Bottom Metadata Card -->
            <Border DockPanel.Dock='Bottom' CornerRadius='9' Background='#0D1119' BorderBrush='#192130' BorderThickness='1' Padding='11,9'>
              <StackPanel>
                <TextBlock x:Name='SideSourceTitle' Text='GITHUB SOURCE' FontSize='9.5' FontWeight='Bold' Foreground='#515E73'/>
                <TextBlock Text='loy-123/Skycord' FontSize='11.5' FontWeight='SemiBold' Foreground='#D6DFEC' Margin='0,2,0,0' FontFamily='Consolas'/>
                <TextBlock x:Name='RepoShaText' Text='checking latest build...' FontSize='10.5' Foreground='#7A8AA3' Margin='0,2,0,0' FontFamily='Consolas'/>
                <Border Height='1' Background='#171E2C' Margin='0,7,0,6'/>
                <TextBlock x:Name='InstalledCountText' Text='Checking local install...' FontSize='10.5' Foreground='#8FA0B8'/>
              </StackPanel>
            </Border>
            <Grid/>
          </DockPanel>
        </Border>

        <!-- RIGHT MAIN AREA -->
        <Grid Grid.Column='1' Margin='22,14,22,18'>
          <Grid.RowDefinitions>
            <RowDefinition Height='Auto'/>
            <RowDefinition Height='Auto'/>
            <RowDefinition Height='Auto'/>
            <RowDefinition Height='Auto'/>
            <RowDefinition Height='*'/>
            <RowDefinition Height='Auto'/>
          </Grid.RowDefinitions>

          <!-- Top Drag & Hero Row -->
          <Grid x:Name='TopDrag' Grid.Row='0' Margin='0,0,0,14' Background='Transparent'>
            <Grid.ColumnDefinitions><ColumnDefinition Width='*'/><ColumnDefinition Width='Auto'/></Grid.ColumnDefinitions>
            <StackPanel Grid.Column='0' Margin='0,4,10,0'>
              <StackPanel Orientation='Horizontal' VerticalAlignment='Center'>
                <TextBlock x:Name='HeroTitle' Text='Install Skycord' FontSize='21' FontWeight='Bold' Foreground='#F4F7FC'/>
                <Border x:Name='StatusPill' Margin='10,2,0,0' CornerRadius='999' Padding='9,2' Background='#132033' BorderBrush='#294369' BorderThickness='1' VerticalAlignment='Center'>
                  <TextBlock x:Name='StatusPillText' Text='READY' FontSize='10' FontWeight='Bold' Foreground='#9DBFEA'/>
                </Border>
              </StackPanel>
              <TextBlock x:Name='HeroSub' Text='Downloads every Skycord plugin, theme, font &amp; core module straight from GitHub.' FontSize='12' Foreground='#7A869B' Margin='0,4,0,0' TextWrapping='Wrap'/>
            </StackPanel>
            <StackPanel Grid.Column='1' Orientation='Horizontal' VerticalAlignment='Top'>
              <Button x:Name='LangSwitchBtn' Style='{StaticResource MiniBtn}' Height='28' Content='EN' Margin='0,0,8,0' FontFamily='Consolas' ToolTip='Change language'/>
              <Button x:Name='MinBtn' Style='{StaticResource WinBtn}' Content='&#x2014;' Margin='0,0,6,0' ToolTip='Minimize'/>
              <Button x:Name='CloseBtn' Style='{StaticResource WinCloseBtn}' Content='&#x2715;' ToolTip='Close'/>
            </StackPanel>
          </Grid>

          <!-- 3 Glass Status Cards -->
          <Grid Grid.Row='1' Margin='0,0,0,11'>
            <Grid.ColumnDefinitions>
              <ColumnDefinition Width='1.45*'/>
              <ColumnDefinition Width='10'/>
              <ColumnDefinition Width='0.95*'/>
              <ColumnDefinition Width='10'/>
              <ColumnDefinition Width='0.9*'/>
            </Grid.ColumnDefinitions>

            <!-- Card 1: Discord -->
            <Border Grid.Column='0' CornerRadius='10' Background='#0E121B' BorderBrush='#1C2434' BorderThickness='1' Padding='11,9'>
              <StackPanel>
                <StackPanel Orientation='Horizontal'>
                  <Ellipse x:Name='DiscordDot' Width='7' Height='7' Fill='#6F7D94' VerticalAlignment='Center'/>
                  <TextBlock x:Name='CardDiscordTitle' Text='DISCORD CLIENT' FontSize='10' FontWeight='Bold' Foreground='#6F7D94' Margin='7,0,0,0'/>
                </StackPanel>
                <ComboBox x:Name='DiscordCombo' Style='{StaticResource SkyCombo}' Margin='0,6,0,3'/>
                <TextBlock x:Name='DiscordMeta' Text='Detecting Discord...' FontSize='10.5' Foreground='#8694AA' TextTrimming='CharacterEllipsis'/>
              </StackPanel>
            </Border>

            <!-- Card 2: Online Package -->
            <Border Grid.Column='2' CornerRadius='10' Background='#0E121B' BorderBrush='#1C2434' BorderThickness='1' Padding='11,9'>
              <StackPanel>
                <StackPanel Orientation='Horizontal'>
                  <Ellipse x:Name='SourceDot' Width='7' Height='7' Fill='#9DBFEA' VerticalAlignment='Center'/>
                  <TextBlock x:Name='CardSourceTitle' Text='PACKAGE SOURCE' FontSize='10' FontWeight='Bold' Foreground='#6F7D94' Margin='7,0,0,0'/>
                </StackPanel>
                <TextBlock x:Name='SourceVal' Text='GitHub Full Suite' FontSize='13' FontWeight='Bold' Foreground='#EEF3FA' Margin='0,6,0,2'/>
                <TextBlock x:Name='SourceMeta' Text='All plugins, themes &amp; assets' FontSize='10.5' Foreground='#8694AA' TextTrimming='CharacterEllipsis'/>
              </StackPanel>
            </Border>

            <!-- Card 3: Auto-Updater / Node -->
            <Border Grid.Column='4' CornerRadius='10' Background='#0E121B' BorderBrush='#1C2434' BorderThickness='1' Padding='11,9'>
              <StackPanel>
                <StackPanel Orientation='Horizontal'>
                  <Ellipse x:Name='NodeDot' Width='7' Height='7' Fill='#6F7D94' VerticalAlignment='Center'/>
                  <TextBlock x:Name='CardNodeTitle' Text='AUTO-UPDATER' FontSize='10' FontWeight='Bold' Foreground='#6F7D94' Margin='7,0,0,0'/>
                </StackPanel>
                <TextBlock x:Name='NodeVal' Text='Checking...' FontSize='13' FontWeight='Bold' Foreground='#EEF3FA' Margin='0,6,0,2'/>
                <TextBlock x:Name='NodeMeta' Text='Background watcher' FontSize='10.5' Foreground='#8694AA' TextTrimming='CharacterEllipsis'/>
              </StackPanel>
            </Border>
          </Grid>

          <!-- Install Options Strip -->
          <Border Grid.Row='2' CornerRadius='9' Background='#0C1017' BorderBrush='#18202F' BorderThickness='1' Padding='12,8' Margin='0,0,0,11'>
            <WrapPanel Orientation='Horizontal'>
              <CheckBox x:Name='ChkPreserve' Style='{StaticResource SkyCheck}' Content='Keep my config, DM folders &amp; themes' IsChecked='True' Margin='0,0,18,0'/>
              <CheckBox x:Name='ChkIcons' Style='{StaticResource SkyCheck}' Content='Apply Skycord icon' IsChecked='True' Margin='0,0,18,0'/>
              <CheckBox x:Name='ChkRestart' Style='{StaticResource SkyCheck}' Content='Auto-restart Discord' IsChecked='True'/>
            </WrapPanel>
          </Border>

          <!-- Progress Bar Card -->
          <Border Grid.Row='3' CornerRadius='9' Background='#0C1017' BorderBrush='#18202F' BorderThickness='1' Padding='12,9' Margin='0,0,0,11'>
            <StackPanel>
              <Grid Margin='0,0,0,6'>
                <TextBlock x:Name='ProgLabel' Text='Ready to download and install Skycord.' FontSize='11.5' FontWeight='SemiBold' Foreground='#C7D1E0'/>
                <TextBlock x:Name='ProgPct' Text='0%' FontSize='11.5' FontWeight='Bold' Foreground='#9DBFEA' FontFamily='Consolas' HorizontalAlignment='Right'/>
              </Grid>
              <Border x:Name='ProgTrack' Height='8' CornerRadius='4' Background='#151B27' ClipToBounds='True'>
                <Border x:Name='ProgFill' Width='0' HorizontalAlignment='Left' CornerRadius='4'>
                  <Border.Background>
                    <LinearGradientBrush StartPoint='0,0' EndPoint='1,0'>
                      <GradientStop Color='#6D9CE3' Offset='0'/>
                      <GradientStop Color='#B8D5FC' Offset='1'/>
                    </LinearGradientBrush>
                  </Border.Background>
                  <Border.Effect>
                    <DropShadowEffect BlurRadius='10' ShadowDepth='0' Color='#9DBFEA' Opacity='0.5'/>
                  </Border.Effect>
                </Border>
              </Border>
            </StackPanel>
          </Border>

          <!-- Live Terminal Activity Log -->
          <Border Grid.Row='4' CornerRadius='10' Background='#07090E' BorderBrush='#181F2D' BorderThickness='1'>
            <Grid>
              <Grid.RowDefinitions><RowDefinition Height='Auto'/><RowDefinition Height='*'/></Grid.RowDefinitions>
              <Border Grid.Row='0' Padding='11,6' BorderBrush='#131924' BorderThickness='0,0,0,1' Background='#0A0D14' CornerRadius='9,9,0,0'>
                <Grid>
                  <TextBlock x:Name='LogHeaderTitle' Text='ACTIVITY LOG' FontSize='10' FontWeight='Bold' Foreground='#59657B' VerticalAlignment='Center'/>
                  <StackPanel Orientation='Horizontal' HorizontalAlignment='Right'>
                    <Button x:Name='DiscordLogBtn' Style='{StaticResource MiniBtn}' Content='Discord Log' Margin='0,0,6,0'/>
                    <Button x:Name='CopyLogBtn' Style='{StaticResource MiniBtn}' Content='Copy'/>
                  </StackPanel>
                </Grid>
              </Border>
              <TextBox x:Name='LogBox' Grid.Row='1' IsReadOnly='True' TextWrapping='Wrap'
                       VerticalScrollBarVisibility='Auto' Background='Transparent' Foreground='#A5B2C6'
                       BorderThickness='0' FontFamily='Consolas' FontSize='11.5' Padding='11,8'
                       IsTabStop='False'/>
            </Grid>
          </Border>

          <!-- Action Footer -->
          <Grid Grid.Row='5' Margin='0,13,0,0'>
            <StackPanel Orientation='Horizontal' HorizontalAlignment='Left'>
              <Button x:Name='InstallBtn' Style='{StaticResource PrimaryBtn}' Content='Install Skycord'/>
              <Button x:Name='UninstallBtn' Style='{StaticResource DangerBtn}' Content='Uninstall' Margin='9,0,0,0'/>
            </StackPanel>
            <StackPanel Orientation='Horizontal' HorizontalAlignment='Right'>
              <Button x:Name='LaunchBtn' Style='{StaticResource GhostBtn}' Content='Launch Discord' Margin='0,0,8,0'/>
              <Button x:Name='FolderBtn' Style='{StaticResource GhostBtn}' Content='Open Folder'/>
            </StackPanel>
          </Grid>
        </Grid>
      </Grid>
    </Grid>
  </Border>
</Window>";

            using (var sr = new StringReader(xaml))
            using (var xr = XmlReader.Create(sr))
            {
                return (Window)XamlReader.Load(xr);
            }
        }

        private static void WireControls()
        {
            _starsCanvas = (Canvas)_win.FindName("StarsCanvas");
            _langView = (Grid)_win.FindName("LangView");
            _mainView = (Grid)_win.FindName("MainView");
            _langLogo = (Image)_win.FindName("LangLogo");
            _langFallback = (Border)_win.FindName("LangFallback");
            _langSubtitle = (TextBlock)_win.FindName("LangSubtitle");
            _langGatePill = (TextBlock)_win.FindName("LangGatePill");
            _langHint = (TextBlock)_win.FindName("LangHint");
            _langContinueBtn = (Button)_win.FindName("LangContinueBtn");
            _langMinBtn = (Button)_win.FindName("LangMinBtn");
            _langCloseBtn = (Button)_win.FindName("LangCloseBtn");
            _langSwitchBtn = (Button)_win.FindName("LangSwitchBtn");

            _sideSub = (TextBlock)_win.FindName("SideSub");
            _sidePipelineTitle = (TextBlock)_win.FindName("SidePipelineTitle");
            _sideSourceTitle = (TextBlock)_win.FindName("SideSourceTitle");
            _cardDiscordTitle = (TextBlock)_win.FindName("CardDiscordTitle");
            _cardSourceTitle = (TextBlock)_win.FindName("CardSourceTitle");
            _cardNodeTitle = (TextBlock)_win.FindName("CardNodeTitle");
            _logHeaderTitle = (TextBlock)_win.FindName("LogHeaderTitle");

            _brandLogo = (Image)_win.FindName("BrandLogo");
            _brandFallback = (Border)_win.FindName("BrandFallback");
            _heroTitle = (TextBlock)_win.FindName("HeroTitle");
            _heroSub = (TextBlock)_win.FindName("HeroSub");
            _statusPill = (Border)_win.FindName("StatusPill");
            _statusPillText = (TextBlock)_win.FindName("StatusPillText");
            _repoShaText = (TextBlock)_win.FindName("RepoShaText");
            _installedCountText = (TextBlock)_win.FindName("InstalledCountText");
            _discordCombo = (ComboBox)_win.FindName("DiscordCombo");
            _discordDot = (Ellipse)_win.FindName("DiscordDot");
            _discordMeta = (TextBlock)_win.FindName("DiscordMeta");
            _sourceDot = (Ellipse)_win.FindName("SourceDot");
            _sourceVal = (TextBlock)_win.FindName("SourceVal");
            _sourceMeta = (TextBlock)_win.FindName("SourceMeta");
            _nodeDot = (Ellipse)_win.FindName("NodeDot");
            _nodeVal = (TextBlock)_win.FindName("NodeVal");
            _nodeMeta = (TextBlock)_win.FindName("NodeMeta");
            _chkPreserve = (CheckBox)_win.FindName("ChkPreserve");
            _chkIcons = (CheckBox)_win.FindName("ChkIcons");
            _chkRestart = (CheckBox)_win.FindName("ChkRestart");
            _progLabel = (TextBlock)_win.FindName("ProgLabel");
            _progPct = (TextBlock)_win.FindName("ProgPct");
            _progFill = (Border)_win.FindName("ProgFill");
            _progTrack = (Border)_win.FindName("ProgTrack");
            _logBox = (TextBox)_win.FindName("LogBox");
            _installBtn = (Button)_win.FindName("InstallBtn");
            _uninstallBtn = (Button)_win.FindName("UninstallBtn");
            _launchBtn = (Button)_win.FindName("LaunchBtn");
            _folderBtn = (Button)_win.FindName("FolderBtn");
            _discordLogBtn = (Button)_win.FindName("DiscordLogBtn");
            _copyLogBtn = (Button)_win.FindName("CopyLogBtn");
            _minBtn = (Button)_win.FindName("MinBtn");
            _closeBtn = (Button)_win.FindName("CloseBtn");

            for (int i = 0; i < 4; i++)
            {
                _stepCards[i] = (Border)_win.FindName("StepCard" + i);
                _stepDots[i] = (Ellipse)_win.FindName("StepDot" + i);
                _stepLabels[i] = (TextBlock)_win.FindName("StepLbl" + i);
                _stepNums[i] = (TextBlock)_win.FindName("StepNum" + i);
            }

            // Load embedded logo from exe resource, or fallback to local/GitHub PNG when run via skycord-setup.ps1
            bool logoLoaded = false;
            try
            {
                var asm = Assembly.GetExecutingAssembly();
                using (var stream = asm.GetManifestResourceStream("skycord.png"))
                {
                    if (stream != null)
                    {
                        var bmp = new BitmapImage();
                        bmp.BeginInit();
                        bmp.CacheOption = BitmapCacheOption.OnLoad;
                        bmp.StreamSource = stream;
                        bmp.EndInit();
                        bmp.Freeze();
                        _brandLogo.Source = bmp;
                        _brandLogo.Visibility = Visibility.Visible;
                        _brandFallback.Visibility = Visibility.Collapsed;
                        _langLogo.Source = bmp;
                        _langLogo.Visibility = Visibility.Visible;
                        _langFallback.Visibility = Visibility.Collapsed;
                        _win.Icon = bmp;
                        logoLoaded = true;
                    }
                }
            }
            catch { }
            if (!logoLoaded)
            {
                try
                {
                    string[] logoPaths =
                    {
                        System.IO.Path.Combine(TargetAssets, "skycord.png"),
                        System.IO.Path.Combine(AppDomain.CurrentDomain.BaseDirectory ?? "", "assets", "skycord.png")
                    };
                    foreach (var lp in logoPaths)
                    {
                        if (!File.Exists(lp)) continue;
                        var bmp = new BitmapImage();
                        bmp.BeginInit();
                        bmp.CacheOption = BitmapCacheOption.OnLoad;
                        bmp.UriSource = new Uri(lp, UriKind.Absolute);
                        bmp.EndInit();
                        bmp.Freeze();
                        _brandLogo.Source = bmp;
                        _brandLogo.Visibility = Visibility.Visible;
                        _brandFallback.Visibility = Visibility.Collapsed;
                        _langLogo.Source = bmp;
                        _langLogo.Visibility = Visibility.Visible;
                        _langFallback.Visibility = Visibility.Collapsed;
                        _win.Icon = bmp;
                        logoLoaded = true;
                        break;
                    }
                }
                catch { }
            }
            if (!logoLoaded)
            {
                Task.Run(async () =>
                {
                    try
                    {
                        using (var hc = new HttpClient { Timeout = TimeSpan.FromSeconds(6) })
                        {
                            hc.DefaultRequestHeaders.Add("User-Agent", "Skycord-Installer/2.0");
                            byte[] png = await hc.GetByteArrayAsync("https://raw.githubusercontent.com/loy-123/Skycord/main/assets/skycord.png");
                            UI(() =>
                            {
                                try
                                {
                                    using (var ms = new MemoryStream(png))
                                    {
                                        var bmp = new BitmapImage();
                                        bmp.BeginInit();
                                        bmp.CacheOption = BitmapCacheOption.OnLoad;
                                        bmp.StreamSource = ms;
                                        bmp.EndInit();
                                        bmp.Freeze();
                                        _brandLogo.Source = bmp;
                                        _brandLogo.Visibility = Visibility.Visible;
                                        _brandFallback.Visibility = Visibility.Collapsed;
                                        _langLogo.Source = bmp;
                                        _langLogo.Visibility = Visibility.Visible;
                                        _langFallback.Visibility = Visibility.Collapsed;
                                        _win.Icon = bmp;
                                    }
                                }
                                catch { }
                            });
                        }
                    }
                    catch { }
                });
            }

            MouseButtonEventHandler dragHandler = (s, e) => { try { if (e.LeftButton == MouseButtonState.Pressed) _win.DragMove(); } catch { } };
            ((Border)_win.FindName("SidebarDrag")).MouseLeftButtonDown += dragHandler;
            ((Grid)_win.FindName("TopDrag")).MouseLeftButtonDown += dragHandler;
            ((Grid)_win.FindName("LangTopDrag")).MouseLeftButtonDown += dragHandler;

            RoutedEventHandler minHandler = (s, e) => _win.WindowState = WindowState.Minimized;
            RoutedEventHandler closeHandler = (s, e) =>
            {
                if (_cts != null) { try { _cts.Cancel(); } catch { } }
                _win.Close();
            };
            _minBtn.Click += minHandler;
            _closeBtn.Click += closeHandler;
            _langMinBtn.Click += minHandler;
            _langCloseBtn.Click += closeHandler;

            // Wire Language Selection Gate cards (single-click selects + previews, double-click enters immediately)
            foreach (var code in SUPPORTED_LANGS)
            {
                string langCode = code;
                var card = (Border)_win.FindName("LangCard_" + langCode);
                var badge = (Border)_win.FindName("LangBadge_" + langCode);
                var chk = (TextBlock)_win.FindName("LangChk_" + langCode);
                if (card == null) continue;
                _langCards[langCode] = card;
                _langBadges[langCode] = badge;
                _langChecks[langCode] = chk;

                card.MouseEnter += (s, e) =>
                {
                    if (_lang != langCode)
                    {
                        card.Background = BrushOf("#131A29");
                        card.BorderBrush = BrushOf("#334666");
                    }
                };
                card.MouseLeave += (s, e) =>
                {
                    if (_lang != langCode)
                    {
                        card.Background = BrushOf("#0E131E");
                        card.BorderBrush = BrushOf("#1E283A");
                    }
                };
                card.MouseLeftButtonDown += (s, e) =>
                {
                    e.Handled = true;
                    SelectLanguageCard(langCode);
                    if (e.ClickCount >= 2) EnterMainView();
                };
            }

            _langContinueBtn.Click += (s, e) => EnterMainView();
            _langSwitchBtn.Click += (s, e) =>
            {
                if (_busy) return;
                SelectLanguageCard(_lang);
                _mainView.Visibility = Visibility.Collapsed;
                _langView.Visibility = Visibility.Visible;
            };

            _installBtn.Click += async (s, e) => await RunInstallAsync();
            _uninstallBtn.Click += async (s, e) => await RunUninstallAsync();
            _launchBtn.Click += (s, e) =>
            {
                var target = SelectedTarget();
                if (target != null && target.Kind == "client")
                {
                    if (File.Exists(TargetClientExe)) { Log("Launching Skycord Client..."); LaunchSkycordClient(); }
                    else Log("Skycord Client is not installed yet. Click Install first.");
                    return;
                }
                if (target != null && target.Kind == "all")
                {
                    if (_discords.Count > 0) { Log("Launching " + _discords[0].Name + "..."); LaunchDiscord(_discords[0]); }
                    else if (File.Exists(TargetClientExe)) { Log("Launching Skycord Client..."); LaunchSkycordClient(); }
                    else Log("Nothing installed yet. Click Install All first.");
                    return;
                }
                var sel = SelectedDiscord();
                if (sel != null) { Log("Launching " + sel.Name + "..."); LaunchDiscord(sel); }
                else if (File.Exists(TargetClientExe)) { Log("Launching Skycord Client..."); LaunchSkycordClient(); }
                else Log("No Discord installation found to launch.");
            };
            _folderBtn.Click += (s, e) =>
            {
                string dir = Directory.Exists(TargetRoot) ? TargetRoot : Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                try { Process.Start("explorer.exe", dir); } catch { }
            };
            _discordLogBtn.Click += (s, e) => ShowSkycordLog();
            _copyLogBtn.Click += (s, e) =>
            {
                try { Clipboard.SetText(_logBox.Text ?? ""); _copyLogBtn.Content = T("btn_copied"); } catch { }
                var t = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(1200) };
                t.Tick += (s2, e2) => { t.Stop(); _copyLogBtn.Content = T("btn_copy"); };
                t.Start();
            };
            _discordCombo.SelectionChanged += (s, e) => UpdateTargetSelectionUi();
        }

        private static void SelectLanguageCard(string langCode)
        {
            if (!SUPPORTED_LANGS.Contains(langCode)) langCode = "en";
            _lang = langCode;
            UI(() =>
            {
                foreach (var code in SUPPORTED_LANGS)
                {
                    Border card;
                    if (!_langCards.TryGetValue(code, out card)) continue;
                    bool sel = (code == _lang);
                    card.Background = BrushOf(sel ? "#162338" : "#0E131E");
                    card.BorderBrush = BrushOf(sel ? "#9DBFEA" : "#1E283A");
                    Border badge;
                    if (_langBadges.TryGetValue(code, out badge) && badge != null)
                    {
                        badge.Background = BrushOf(sel ? "#213656" : "#151F31");
                        badge.BorderBrush = BrushOf(sel ? "#6D9CE3" : "#253550");
                    }
                    TextBlock chk;
                    if (_langChecks.TryGetValue(code, out chk) && chk != null)
                    {
                        chk.Visibility = sel ? Visibility.Visible : Visibility.Collapsed;
                    }
                }
                _langGatePill.Text = T("online_installer");
                _langSubtitle.Text = T("gate_sub");
                _langContinueBtn.Content = T("gate_continue");
                _langHint.Text = T("gate_hint");
            });
        }

        private static void EnterMainView()
        {
            ApplyLanguage();
            _langView.Visibility = Visibility.Collapsed;
            _mainView.Visibility = Visibility.Visible;
            if (!_enteredMain)
            {
                _enteredMain = true;
                RefreshEnvironment(false);
            }
            else
            {
                RefreshEnvironment(true);
            }
        }

        private static void ApplyLanguage()
        {
            UI(() =>
            {
                _langSwitchBtn.Content = _lang.ToUpperInvariant();
                _sideSub.Text = T("online_installer");
                _sidePipelineTitle.Text = T("install_pipeline");
                _stepLabels[0].Text = T("step0");
                _stepLabels[1].Text = T("step1");
                _stepLabels[2].Text = T("step2");
                _stepLabels[3].Text = T("step3");
                _sideSourceTitle.Text = T("github_source");
                if (string.IsNullOrEmpty(_latestSha))
                    _repoShaText.Text = T("checking_build");
                else
                {
                    string shortSha = _latestSha.Substring(0, Math.Min(7, _latestSha.Length));
                    _repoShaText.Text = REPO_BRANCH + " \u00B7 " + shortSha;
                    _sourceMeta.Text = TF("source_meta_commit", shortSha);
                }

                _heroTitle.Text = _alreadyInstalled ? T("hero_update") : T("hero_install");
                _heroSub.Text = T("hero_sub");
                if (!_busy) _statusPillText.Text = T("pill_ready");

                _cardDiscordTitle.Text = T("card_discord");
                _cardSourceTitle.Text = T("card_source");
                _cardNodeTitle.Text = T("card_node");
                _sourceVal.Text = T("source_val");
                if (string.IsNullOrEmpty(_latestSha)) _sourceMeta.Text = T("source_meta_default");

                _chkPreserve.Content = T("chk_preserve");
                _chkIcons.Content = T("chk_icons");
                _chkRestart.Content = T("chk_restart");
                if (!_busy && _progPct.Text == "0%") _progLabel.Text = T("prog_ready");

                _logHeaderTitle.Text = T("activity_log");
                _discordLogBtn.Content = T("btn_discord_log");
                _copyLogBtn.Content = T("btn_copy");
                _uninstallBtn.Content = T("btn_uninstall");
                _folderBtn.Content = T("btn_folder");
                UpdateTargetSelectionUi();
            });
        }

        private static void UpdateTargetSelectionUi()
        {
            UI(() =>
            {
                var t = SelectedTarget();
                bool hasClient = File.Exists(TargetClientExe);
                if (t == null || t.Kind == "all")
                {
                    _discordDot.Fill = BrushOf("#6FE0A0");
                    _discordMeta.Text = T("target_all_meta");
                    _installBtn.Content = T("btn_install_all");
                    _launchBtn.Content = (_discords.Count == 0 && hasClient) ? T("btn_launch_client") : T("btn_launch");
                }
                else if (t.Kind == "client")
                {
                    _discordDot.Fill = BrushOf(hasClient ? "#6FE0A0" : "#9DBFEA");
                    _discordMeta.Text = hasClient ? T("target_client_installed") : T("target_client_ready");
                    _installBtn.Content = hasClient ? T("btn_update") : T("btn_install_client");
                    _launchBtn.Content = T("btn_launch_client");
                }
                else if (t.Discord != null)
                {
                    bool patched = IsDiscordPatched(t.Discord);
                    _discordDot.Fill = BrushOf("#6FE0A0");
                    _discordMeta.Text = patched ? T("discord_patched") : T("discord_ready");
                    _installBtn.Content = patched ? T("btn_update") : T("btn_install");
                    _launchBtn.Content = T("btn_launch");
                }
                if (!_busy)
                {
                    _installBtn.IsEnabled = true;
                    _uninstallBtn.IsEnabled = _discords.Count > 0 || hasClient;
                }
            });
        }

        private static SolidColorBrush BrushOf(string hex)
        {
            return (SolidColorBrush)new BrushConverter().ConvertFromString(hex);
        }

        private static void UI(Action act)
        {
            if (_win == null) return;
            if (_win.Dispatcher.CheckAccess()) act();
            else _win.Dispatcher.BeginInvoke(act);
        }

        private static void Log(string msg)
        {
            string line = "[" + DateTime.Now.ToString("HH:mm:ss") + "] " + msg;
            UI(() =>
            {
                if (_logBox.Text.Length > 0) _logBox.AppendText(Environment.NewLine);
                _logBox.AppendText(line);
                _logBox.ScrollToEnd();
            });
        }

        private static void SetProgress(double pct, string label)
        {
            pct = Math.Max(0, Math.Min(100, pct));
            UI(() =>
            {
                _progLabel.Text = label;
                _progPct.Text = ((int)Math.Round(pct)) + "%";
                double totalW = _progTrack.ActualWidth > 10 ? _progTrack.ActualWidth : 580;
                _progFill.Width = Math.Round((pct / 100.0) * totalW);
            });
        }

        private static void SetStatusPill(string text, string fgHex, string bgHex, string borderHex)
        {
            UI(() =>
            {
                _statusPillText.Text = text;
                _statusPillText.Foreground = BrushOf(fgHex);
                _statusPill.Background = BrushOf(bgHex);
                _statusPill.BorderBrush = BrushOf(borderHex);
            });
        }

        private static void SetStep(int idx, string mode)
        {
            // mode: idle | active | done | err
            UI(() =>
            {
                if (idx < 0 || idx >= 4) return;
                if (mode == "active")
                {
                    _stepCards[idx].Background = BrushOf("#131B28");
                    _stepCards[idx].BorderBrush = BrushOf("#25354E");
                    _stepDots[idx].Fill = BrushOf("#9DBFEA");
                    _stepLabels[idx].Foreground = BrushOf("#E9F1FC");
                    _stepNums[idx].Foreground = BrushOf("#8BB5EE");
                    _stepNums[idx].Text = "0" + (idx + 1);
                }
                else if (mode == "done")
                {
                    _stepCards[idx].Background = BrushOf("#0E1A15");
                    _stepCards[idx].BorderBrush = BrushOf("#1E3B2E");
                    _stepDots[idx].Fill = BrushOf("#6FE0A0");
                    _stepLabels[idx].Foreground = BrushOf("#8EE8B4");
                    _stepNums[idx].Foreground = BrushOf("#6FE0A0");
                    _stepNums[idx].Text = "\u2713";
                }
                else if (mode == "err")
                {
                    _stepCards[idx].Background = BrushOf("#231216");
                    _stepCards[idx].BorderBrush = BrushOf("#552630");
                    _stepDots[idx].Fill = BrushOf("#F0747E");
                    _stepLabels[idx].Foreground = BrushOf("#FF9CA4");
                    _stepNums[idx].Foreground = BrushOf("#F0747E");
                    _stepNums[idx].Text = "!";
                }
                else
                {
                    _stepCards[idx].Background = Brushes.Transparent;
                    _stepCards[idx].BorderBrush = Brushes.Transparent;
                    _stepDots[idx].Fill = BrushOf("#30394A");
                    _stepLabels[idx].Foreground = BrushOf("#69758A");
                    _stepNums[idx].Foreground = BrushOf("#3F4A5C");
                    _stepNums[idx].Text = "0" + (idx + 1);
                }
            });
        }

        private static void SetBusy(bool busy)
        {
            _busy = busy;
            UI(() =>
            {
                bool hasClient = File.Exists(TargetClientExe);
                _installBtn.IsEnabled = !busy;
                _uninstallBtn.IsEnabled = !busy && (_discords.Count > 0 || hasClient);
                _discordCombo.IsEnabled = !busy;
                _chkPreserve.IsEnabled = !busy;
                _chkIcons.IsEnabled = !busy;
                _chkRestart.IsEnabled = !busy;
                if (_langSwitchBtn != null) _langSwitchBtn.IsEnabled = !busy;
            });
        }

        private static InstallTarget SelectedTarget()
        {
            InstallTarget sel = null;
            if (_win != null)
            {
                if (_win.Dispatcher.CheckAccess()) sel = _discordCombo.SelectedItem as InstallTarget;
                else _win.Dispatcher.Invoke(() => sel = _discordCombo.SelectedItem as InstallTarget);
            }
            return sel;
        }

        private static DiscordInstall SelectedDiscord()
        {
            var t = SelectedTarget();
            if (t != null && t.Discord != null) return t.Discord;
            return _discords.Count > 0 ? _discords[0] : null;
        }

        private static void StartStarfield()
        {
            try
            {
                var rng = new Random();
                var stars = new List<Tuple<Ellipse, double, double, double>>();
                for (int i = 0; i < 48; i++)
                {
                    double sz = 0.9 + rng.NextDouble() * 1.5;
                    var el = new Ellipse
                    {
                        Width = sz,
                        Height = sz,
                        Fill = BrushOf(rng.NextDouble() < 0.35 ? "#9DBFEA" : "#FFFFFF"),
                        Opacity = 0.06 + rng.NextDouble() * 0.25
                    };
                    Canvas.SetLeft(el, rng.NextDouble() * 830);
                    Canvas.SetTop(el, rng.NextDouble() * 550);
                    _starsCanvas.Children.Add(el);
                    stars.Add(Tuple.Create(el, el.Opacity, rng.NextDouble() * 6.28, 0.5 + rng.NextDouble() * 1.3));
                }
                var sw = Stopwatch.StartNew();
                var timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(55) };
                timer.Tick += (s, e) =>
                {
                    if (_win.WindowState == WindowState.Minimized) return;
                    double t = sw.Elapsed.TotalSeconds;
                    foreach (var st in stars)
                    {
                        st.Item1.Opacity = st.Item2 * (0.45 + 0.55 * (0.5 + 0.5 * Math.Sin(t * st.Item4 + st.Item3)));
                    }
                };
                timer.Start();
                _win.Closed += (s, e) => timer.Stop();
            }
            catch { }
        }

        private static Version ParseAppVersion(string folderName)
        {
            try { return new Version(folderName.Replace("app-", "")); }
            catch { return new Version(0, 0, 0, 0); }
        }

        private static int ParseCoreNumber(string dirName)
        {
            var m = Regex.Match(dirName, @"-(\d+)$");
            return m.Success ? int.Parse(m.Groups[1].Value) : 0;
        }

        private static List<DiscordInstall> DetectDiscords()
        {
            var list = new List<DiscordInstall>();
            var channels = new[]
            {
                new { Name = "Discord",        Folder = "Discord",       Exe = "Discord.exe" },
                new { Name = "Discord PTB",    Folder = "DiscordPTB",    Exe = "DiscordPTB.exe" },
                new { Name = "Discord Canary", Folder = "DiscordCanary", Exe = "DiscordCanary.exe" }
            };
            foreach (var ch in channels)
            {
                string dir = System.IO.Path.Combine(LocalAppData, ch.Folder);
                if (!Directory.Exists(dir)) continue;
                var apps = Directory.GetDirectories(dir, "app-*")
                    .OrderByDescending(d => ParseAppVersion(System.IO.Path.GetFileName(d)))
                    .ToList();
                var cores = new List<string>();
                string latestVer = "installed";
                string latestApp = "";
                foreach (var app in apps)
                {
                    if (string.IsNullOrEmpty(latestApp))
                    {
                        latestApp = app;
                        latestVer = "v" + System.IO.Path.GetFileName(app).Replace("app-", "");
                    }
                    string modDir = System.IO.Path.Combine(app, "modules");
                    if (!Directory.Exists(modDir)) continue;
                    var modSubs = Directory.GetDirectories(modDir, "discord_desktop_core*")
                        .OrderByDescending(d => ParseCoreNumber(System.IO.Path.GetFileName(d)));
                    foreach (var m in modSubs)
                    {
                        string idx = System.IO.Path.Combine(m, "discord_desktop_core", "index.js");
                        if (File.Exists(idx)) cores.Add(idx);
                    }
                }
                if (cores.Count > 0)
                {
                    list.Add(new DiscordInstall
                    {
                        Name = ch.Name,
                        Dir = dir,
                        LatestApp = latestApp,
                        Version = latestVer,
                        ExeName = ch.Exe,
                        CoreIndexFiles = cores
                    });
                }
            }
            return list;
        }

        private static bool IsDiscordPatched(DiscordInstall d)
        {
            try
            {
                if (d == null || d.CoreIndexFiles.Count == 0) return false;
                string head = File.ReadAllText(d.CoreIndexFiles[0]);
                return head.StartsWith(MARKER);
            }
            catch { return false; }
        }

        private static void DetectNode()
        {
            _nodeExe = null;
            _nodeVersion = null;
            var candidates = new List<string>();
            try
            {
                string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
                foreach (var part in pathEnv.Split(';'))
                {
                    string p = part.Trim();
                    if (p.Length > 0) candidates.Add(System.IO.Path.Combine(p, "node.exe"));
                }
            }
            catch { }
            candidates.Add(System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"));
            candidates.Add(System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe"));
            candidates.Add(System.IO.Path.Combine(LocalAppData, "Programs", "nodejs", "node.exe"));
            foreach (var c in candidates)
            {
                if (File.Exists(c)) { _nodeExe = c; break; }
            }
            if (_nodeExe != null)
            {
                try
                {
                    var psi = new ProcessStartInfo(_nodeExe, "-v")
                    {
                        UseShellExecute = false,
                        RedirectStandardOutput = true,
                        CreateNoWindow = true
                    };
                    using (var p = Process.Start(psi))
                    {
                        _nodeVersion = (p.StandardOutput.ReadToEnd() ?? "").Trim();
                        p.WaitForExit(1500);
                    }
                }
                catch { _nodeVersion = "found"; }
            }
        }

        private static void RefreshEnvironment(bool quiet)
        {
            _discords = DetectDiscords();
            DetectNode();

            int localPlugins = 0;
            try
            {
                if (Directory.Exists(TargetPlugins))
                {
                    localPlugins = Directory.GetFiles(TargetPlugins, "*.js")
                        .Count(f => { string n = System.IO.Path.GetFileName(f); return !n.StartsWith("_") && !n.StartsWith("."); });
                }
            }
            catch { }

            bool hasClientExe = File.Exists(TargetClientExe);
            bool alreadyInstalled = (_discords.Any(IsDiscordPatched) || hasClientExe) && File.Exists(System.IO.Path.Combine(TargetData, "loader.js"));
            _alreadyInstalled = alreadyInstalled;
            _localPluginsCount = localPlugins;

            UI(() =>
            {
                var prev = _discordCombo.SelectedItem as InstallTarget;
                string prevKind = prev != null ? prev.Kind : "all";
                string prevDir = (prev != null && prev.Discord != null) ? prev.Discord.Dir : null;

                _discordCombo.Items.Clear();
                _discordCombo.Items.Add(new InstallTarget { Kind = "all", Label = T("target_all") });
                foreach (var d in _discords)
                {
                    _discordCombo.Items.Add(new InstallTarget { Kind = "discord", Discord = d, Label = d.ToString() });
                }
                _discordCombo.Items.Add(new InstallTarget { Kind = "client", Label = T("target_client") });

                int pick = 0;
                for (int i = 0; i < _discordCombo.Items.Count; i++)
                {
                    var it = _discordCombo.Items[i] as InstallTarget;
                    if (it == null) continue;
                    if (it.Kind == prevKind && (prevKind != "discord" || (it.Discord != null && it.Discord.Dir == prevDir)))
                    {
                        pick = i;
                        break;
                    }
                }
                _discordCombo.SelectedIndex = pick;

                if (_nodeExe != null)
                {
                    _nodeDot.Fill = BrushOf("#6FE0A0");
                    _nodeVal.Text = "Node " + (_nodeVersion ?? "OK");
                    _nodeMeta.Text = T("node_ready");
                }
                else
                {
                    _nodeDot.Fill = BrushOf("#E8C478");
                    _nodeVal.Text = T("node_standalone");
                    _nodeMeta.Text = T("node_standalone_meta");
                }

                if (alreadyInstalled)
                {
                    _heroTitle.Text = T("hero_update");
                    _installedCountText.Text = TF("installed_plugins", localPlugins);
                }
                else
                {
                    _heroTitle.Text = T("hero_install");
                    _installedCountText.Text = localPlugins > 0 ? TF("local_plugins", localPlugins) : T("not_installed");
                }

                UpdateTargetSelectionUi();
                SetStep(0, "done");
                if (!quiet)
                {
                    SetStep(1, "idle");
                    SetStep(2, "idle");
                    SetStep(3, alreadyInstalled ? "done" : "idle");
                }
            });

            if (!quiet)
            {
                Log(TF("log_ready", REPO_OWNER, REPO_NAME, REPO_BRANCH));
                if (_discords.Count > 0)
                {
                    Log(TF("log_detected", string.Join(", ", _discords.Select(d => d.Name + " " + d.Version))));
                    try
                    {
                        string ls = System.IO.Path.Combine(_discords[0].Dir, "launcher_settings.toml");
                        if (File.Exists(ls) && Regex.IsMatch(File.ReadAllText(ls), @"distribution\s*=\s*""phoenix""", RegexOptions.IgnoreCase))
                            Log("Notice: Discord Phoenix is active — installer will automatically switch launcher_settings.toml to Classic Electron (\"app\") so Skycord loads natively.");
                    }
                    catch { }
                }
                else
                {
                    bool hasPhoenixOnly = false;
                    try
                    {
                        string dDir = System.IO.Path.Combine(LocalAppData, "Discord");
                        if (Directory.Exists(dDir) && Directory.GetDirectories(dDir, "phoenix-*").Length > 0) hasPhoenixOnly = true;
                    }
                    catch { }
                    if (hasPhoenixOnly)
                        Log("Discord Phoenix detected without a classic Electron app-* folder. Please download Standalone Skycord.exe from https://loy-123.github.io/Skycord/ for Phoenix-proof Desktop.");
                    else
                        Log(T("log_no_discord"));
                }
            }
        }

        private static async Task FetchLatestCommitAsync()
        {
            try
            {
                using (var hc = new HttpClient { Timeout = TimeSpan.FromSeconds(8) })
                {
                    hc.DefaultRequestHeaders.Add("User-Agent", "Skycord-Installer/2.0");
                    hc.DefaultRequestHeaders.Add("Accept", "application/vnd.github+json");
                    string body = await hc.GetStringAsync(COMMIT_API_URL);
                    var m = Regex.Match(body, "\"sha\"\\s*:\\s*\"([a-f0-9]{7,40})\"");
                    if (m.Success)
                    {
                        _latestSha = m.Groups[1].Value;
                        string shortSha = _latestSha.Substring(0, Math.Min(7, _latestSha.Length));
                        UI(() =>
                        {
                            _repoShaText.Text = REPO_BRANCH + " \u00B7 " + shortSha;
                            _sourceDot.Fill = BrushOf("#6FE0A0");
                            _sourceMeta.Text = TF("source_meta_commit", shortSha);
                        });
                    }
                }
            }
            catch
            {
                UI(() => { _repoShaText.Text = REPO_BRANCH + " \u00B7 " + T("live_archive"); });
            }
        }

        // ==================== FULL ONLINE INSTALL ====================
        private static async Task RunInstallAsync()
        {
            if (_busy) return;
            var target = SelectedTarget() ?? new InstallTarget { Kind = "all", Label = T("target_all") };
            bool isAll = target.Kind == "all";
            bool isClientOnly = target.Kind == "client";
            bool wantDiscordPatch = isAll || target.Kind == "discord";
            bool wantSkycordClient = isAll || isClientOnly;

            var discordsToPatch = new List<DiscordInstall>();
            if (isAll)
            {
                discordsToPatch.AddRange(_discords);
            }
            else if (target.Kind == "discord")
            {
                if (target.Discord == null)
                {
                    Log("Cannot install: Discord desktop app not found.");
                    return;
                }
                discordsToPatch.Add(target.Discord);
            }

            bool preserveUser = _chkPreserve.IsChecked == true;
            bool applyIcons = _chkIcons.IsChecked == true;
            bool autoRestart = _chkRestart.IsChecked == true;

            _cts = new CancellationTokenSource();
            SetBusy(true);
            SetStatusPill(T("pill_downloading"), "#9DBFEA", "#132033", "#294369");
            SetStep(0, "done"); SetStep(1, "active"); SetStep(2, "idle"); SetStep(3, "idle");
            SetProgress(4, T("prog_connecting"));
            Log("------------------------------------------------------");
            if (isAll) Log("Starting INSTALL ALL (Regular Discord + Phoenix + Skycord Client)...");
            else if (isClientOnly) Log("Starting Skycord Client (Standalone WebView2) installation...");
            else Log(TF("log_start", target.Discord.Name, target.Discord.Version));

            string tmpZip = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "skycord-dl-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".zip");
            string tmpExe = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "skycord-client-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".exe");
            try
            {
                await Task.Run(async () =>
                {
                    double zipStart = 4.0;
                    double zipSpan = wantSkycordClient ? 28.0 : 50.0;

                    // 1. Download entire Skycord repository ZIP from GitHub
                    await DownloadArchiveAsync(tmpZip, _cts.Token, zipStart, zipSpan);

                    // 2. Prepare directories & migrate legacy beecord user data if needed
                    double prepPct = wantSkycordClient ? 34.0 : 58.0;
                    SetProgress(prepPct, T("prog_prep"));
                    foreach (var d in new[] { TargetRoot, TargetData, TargetPlugins, TargetThemes, TargetAssets, TargetLogs })
                        Directory.CreateDirectory(d);
                    MigrateLegacyUserData();

                    // 3. Extract ALL Skycord files from ZIP with Zip-Slip protection
                    SetProgress(prepPct + 2.0, T("prog_extract"));
                    var counts = ExtractSkycordZip(tmpZip, preserveUser, prepPct + 2.0, wantSkycordClient ? 10.0 : 18.0);
                    Log(string.Format("Extracted {0} total files ({1} plugins, {2} core, {3} themes, {4} assets).",
                        counts.Item1, counts.Item2, counts.Item3, counts.Item4, counts.Item5));

                    // Record update-state.json so watcher knows we are already up to date
                    if (!string.IsNullOrEmpty(_latestSha))
                    {
                        try
                        {
                            long unixMs = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
                            string stateJson = "{\"sha\":\"" + _latestSha + "\",\"updatedAt\":" + unixMs + "}";
                            File.WriteAllText(System.IO.Path.Combine(TargetLogs, "update-state.json"), stateJson, Encoding.UTF8);
                        }
                        catch { }
                    }

                    // Keep a local copy of this standalone installer in %APPDATA%\skycord\ if run from elsewhere
                    try
                    {
                        string selfExe = Assembly.GetExecutingAssembly().Location;
                        string dstExe = System.IO.Path.Combine(TargetRoot, "skycord-installer.exe");
                        if (!string.IsNullOrEmpty(selfExe) && File.Exists(selfExe) &&
                            !string.Equals(System.IO.Path.GetFullPath(selfExe), System.IO.Path.GetFullPath(dstExe), StringComparison.OrdinalIgnoreCase))
                        {
                            File.Copy(selfExe, dstExe, true);
                        }
                    }
                    catch { }

                    // 4. Download & install standalone Skycord.exe (Phoenix-Proof WebView2 client) when Install All or Client Only
                    if (wantSkycordClient)
                    {
                        await DownloadSkycordClientAsync(tmpExe, _cts.Token, 48.0, 38.0);
                        SetStep(1, "done");
                        SetStep(2, "active");
                        SetStatusPill(T("pill_installing"), "#9DBFEA", "#132033", "#294369");
                        SetProgress(88, T("prog_client_shortcuts"));
                        InstallSkycordClientBinary(tmpExe);
                    }
                    else
                    {
                        SetStep(1, "done");
                        SetStep(2, "active");
                        SetStatusPill(T("pill_installing"), "#9DBFEA", "#132033", "#294369");
                    }

                    // 5. Patch Regular Discord installation(s) + handle Discord Phoenix
                    if (wantDiscordPatch && discordsToPatch.Count > 0)
                    {
                        double patchPct = wantSkycordClient ? 91.0 : 82.0;
                        foreach (var d in discordsToPatch)
                        {
                            SetProgress(patchPct, TF("prog_patch", d.Name));
                            CleanLegacyAndVencord(d);
                            PatchDiscordCore(d);
                            if (applyIcons) ApplyDiscordIcons(d);
                            if (isAll) CreatePhoenixShortcutIfPresent(d);
                        }
                        if (_nodeExe != null)
                        {
                            SetProgress(94, T("prog_watcher"));
                            InstallWatcher();
                        }
                        else
                        {
                            Log("Node.js not found — skipped background watcher (Skycord still works 100% inside Discord!).");
                        }
                    }
                    else if (isAll && discordsToPatch.Count == 0)
                    {
                        Log("No classic Electron Discord app-* found — Skycord Client (Skycord.exe) installed for full Phoenix-proof Desktop access!");
                    }

                    // 6. Restart Discord or launch Skycord Client cleanly if requested
                    if (autoRestart)
                    {
                        if (wantDiscordPatch && discordsToPatch.Count > 0)
                        {
                            SetProgress(97, TF("prog_restart", discordsToPatch[0].Name));
                            RestartDiscord(discordsToPatch[0]);
                        }
                        else if (wantSkycordClient && File.Exists(TargetClientExe))
                        {
                            SetProgress(97, "Launching Skycord Client...");
                            LaunchSkycordClient();
                        }
                    }

                    SetProgress(100, T("prog_success"));
                    SetStep(2, "done");
                    SetStep(3, "done");
                    SetStatusPill(T("pill_installed"), "#6FE0A0", "#0E2017", "#215038");
                    Log(isAll ? T("log_success_all") : T("log_success"));
                });

                RefreshEnvironment(true);
                SetStep(0, "done"); SetStep(1, "done"); SetStep(2, "done"); SetStep(3, "done");
            }
            catch (Exception ex)
            {
                SetStep(2, "err");
                SetStatusPill(T("pill_failed"), "#FF9CA4", "#291418", "#612A34");
                SetProgress(0, TF("prog_fail", ex.Message));
                Log("ERROR: " + ex.Message);
            }
            finally
            {
                try { if (File.Exists(tmpZip)) File.Delete(tmpZip); } catch { }
                try { if (File.Exists(tmpExe)) File.Delete(tmpExe); } catch { }
                SetBusy(false);
            }
        }

        private static async Task DownloadArchiveAsync(string destZip, CancellationToken ct, double startPct, double spanPct)
        {
            string[] urls = { ZIP_URL_PRIMARY, ZIP_URL_FALLBACK };
            Exception lastErr = null;
            foreach (var url in urls)
            {
                try
                {
                    Log("Downloading package from " + url);
                    using (var handler = new HttpClientHandler { AllowAutoRedirect = true, AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate })
                    using (var hc = new HttpClient(handler) { Timeout = TimeSpan.FromMinutes(3) })
                    {
                        hc.DefaultRequestHeaders.Add("User-Agent", "Skycord-Installer/2.0");
                        using (var resp = await hc.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, ct))
                        {
                            resp.EnsureSuccessStatusCode();
                            long? totalBytes = resp.Content.Headers.ContentLength;
                            using (var src = await resp.Content.ReadAsStreamAsync())
                            using (var dst = new FileStream(destZip, FileMode.Create, FileAccess.Write, FileShare.None, 65536))
                            {
                                var buf = new byte[65536];
                                long received = 0;
                                int read;
                                var lastUi = Stopwatch.StartNew();
                                while ((read = await src.ReadAsync(buf, 0, buf.Length, ct)) > 0)
                                {
                                    dst.Write(buf, 0, read);
                                    received += read;
                                    if (lastUi.ElapsedMilliseconds >= 75)
                                    {
                                        lastUi.Restart();
                                        double mb = received / (1024.0 * 1024.0);
                                        if (totalBytes.HasValue && totalBytes.Value > 0)
                                        {
                                            double frac = (double)received / totalBytes.Value;
                                            double totMb = totalBytes.Value / (1024.0 * 1024.0);
                                            SetProgress(startPct + frac * spanPct, TF("prog_dl_total", mb, totMb));
                                        }
                                        else
                                        {
                                            double fakeFrac = Math.Min(0.95, mb / 6.0);
                                            SetProgress(startPct + fakeFrac * spanPct, TF("prog_dl", mb));
                                        }
                                    }
                                }
                                double finalMb = received / (1024.0 * 1024.0);
                                SetProgress(startPct + spanPct, TF("prog_dl_done", finalMb));
                                Log(string.Format("Downloaded {0:F2} MB cleanly.", finalMb));
                                return;
                            }
                        }
                    }
                }
                catch (Exception ex)
                {
                    lastErr = ex;
                    Log("Download attempt failed: " + ex.Message);
                }
            }
            throw new Exception("Could not download Skycord from GitHub: " + (lastErr != null ? lastErr.Message : "network error"));
        }

        private static async Task DownloadSkycordClientAsync(string destExe, CancellationToken ct, double startPct, double spanPct)
        {
            Log("Downloading standalone Skycord Client (Skycord.exe) from GitHub Releases...");
            using (var handler = new HttpClientHandler { AllowAutoRedirect = true })
            using (var hc = new HttpClient(handler) { Timeout = TimeSpan.FromMinutes(6) })
            {
                hc.DefaultRequestHeaders.Add("User-Agent", "Skycord-Installer/2.0");
                using (var resp = await hc.GetAsync(CLIENT_EXE_URL, HttpCompletionOption.ResponseHeadersRead, ct))
                {
                    resp.EnsureSuccessStatusCode();
                    long? totalBytes = resp.Content.Headers.ContentLength;
                    using (var src = await resp.Content.ReadAsStreamAsync())
                    using (var dst = new FileStream(destExe, FileMode.Create, FileAccess.Write, FileShare.None, 131072))
                    {
                        var buf = new byte[131072];
                        long received = 0;
                        int read;
                        var lastUi = Stopwatch.StartNew();
                        while ((read = await src.ReadAsync(buf, 0, buf.Length, ct)) > 0)
                        {
                            dst.Write(buf, 0, read);
                            received += read;
                            if (lastUi.ElapsedMilliseconds >= 90)
                            {
                                lastUi.Restart();
                                double mb = received / (1024.0 * 1024.0);
                                if (totalBytes.HasValue && totalBytes.Value > 0)
                                {
                                    double frac = (double)received / totalBytes.Value;
                                    double totMb = totalBytes.Value / (1024.0 * 1024.0);
                                    SetProgress(startPct + frac * spanPct, TF("prog_dl_client_total", mb, totMb));
                                }
                                else
                                {
                                    SetProgress(startPct + Math.Min(0.95, mb / 75.0) * spanPct, TF("prog_dl_client", mb));
                                }
                            }
                        }
                        if (received < 1024 * 1024)
                            throw new Exception("Downloaded Skycord.exe was invalid or incomplete (" + received + " bytes).");
                        double finalMb = received / (1024.0 * 1024.0);
                        SetProgress(startPct + spanPct, string.Format("Skycord Client downloaded ({0:F1} MB).", finalMb));
                        Log(string.Format("Downloaded Skycord.exe ({0:F1} MB) cleanly.", finalMb));
                    }
                }
            }
        }

        private static void StopRunningSkycordClient()
        {
            int selfPid = Process.GetCurrentProcess().Id;
            try
            {
                foreach (var p in Process.GetProcessesByName("Skycord"))
                {
                    try
                    {
                        if (p.Id == selfPid) continue;
                        p.CloseMainWindow();
                        if (!p.WaitForExit(1200) && !p.HasExited)
                        {
                            p.Kill();
                            p.WaitForExit(3000);
                        }
                    }
                    catch { }
                    finally { try { p.Dispose(); } catch { } }
                }
            }
            catch { }
        }

        private static void InstallSkycordClientBinary(string downloadedExe)
        {
            StopRunningSkycordClient();
            Directory.CreateDirectory(TargetRoot);
            File.Copy(downloadedExe, TargetClientExe, true);
            string icoPath = System.IO.Path.Combine(TargetAssets, "skycord.ico");
            string iconLoc = (File.Exists(icoPath) ? icoPath : TargetClientExe) + ",0";

            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            string startDir = System.IO.Path.Combine(AppData, "Microsoft", "Windows", "Start Menu", "Programs", "Skycord");
            Directory.CreateDirectory(startDir);

            CreateAppShortcut(System.IO.Path.Combine(desktop, "Skycord.lnk"), TargetClientExe, "", TargetRoot, iconLoc, "Skycord Standalone Desktop (Phoenix-Proof)");
            CreateAppShortcut(System.IO.Path.Combine(startDir, "Skycord.lnk"), TargetClientExe, "", TargetRoot, iconLoc, "Skycord Standalone Desktop (Phoenix-Proof)");
            SHChangeNotify(0x08000000, 0x0000, IntPtr.Zero, IntPtr.Zero);
            Log("Installed Skycord Client -> " + TargetClientExe + " (+ Desktop & Start Menu shortcuts).");
        }

        private static void CreatePhoenixShortcutIfPresent(DiscordInstall d)
        {
            try
            {
                if (d == null || !Directory.Exists(d.Dir)) return;
                if (Directory.GetDirectories(d.Dir, "phoenix-*").Length == 0) return;
                string rootExe = System.IO.Path.Combine(d.Dir, d.ExeName);
                if (!File.Exists(rootExe)) return;
                string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                string ico = System.IO.Path.Combine(d.Dir, "phoenix", "channel-icon.ico");
                if (!File.Exists(ico)) ico = System.IO.Path.Combine(d.Dir, "app.ico.skycord.bak");
                if (!File.Exists(ico)) ico = rootExe;
                CreateAppShortcut(
                    System.IO.Path.Combine(desktop, "Discord Phoenix.lnk"),
                    rootExe,
                    "--distribution=phoenix",
                    d.Dir,
                    ico + ",0",
                    "Official Discord Phoenix (Native)");
                Log("Created Desktop shortcut 'Discord Phoenix' so you can still launch native Phoenix anytime.");
            }
            catch { }
        }

        private static void CreateAppShortcut(string lnkPath, string targetPath, string args, string workDir, string iconLocation, string desc)
        {
            object shell = null;
            object sc = null;
            try
            {
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) return;
                shell = Activator.CreateInstance(shellType);
                sc = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
                if (sc != null)
                {
                    Type t = sc.GetType();
                    t.InvokeMember("TargetPath", BindingFlags.SetProperty, null, sc, new object[] { targetPath });
                    if (!string.IsNullOrEmpty(args))
                        t.InvokeMember("Arguments", BindingFlags.SetProperty, null, sc, new object[] { args });
                    if (!string.IsNullOrEmpty(workDir))
                        t.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, sc, new object[] { workDir });
                    if (!string.IsNullOrEmpty(iconLocation))
                        t.InvokeMember("IconLocation", BindingFlags.SetProperty, null, sc, new object[] { iconLocation });
                    if (!string.IsNullOrEmpty(desc))
                        t.InvokeMember("Description", BindingFlags.SetProperty, null, sc, new object[] { desc });
                    t.InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
                }
            }
            catch { }
            finally
            {
                if (sc != null) { try { Marshal.FinalReleaseComObject(sc); } catch { } }
                if (shell != null) { try { Marshal.FinalReleaseComObject(shell); } catch { } }
            }
        }

        private static void RemoveSkycordClientFiles(bool includePhoenixShortcut)
        {
            StopRunningSkycordClient();
            try { if (File.Exists(TargetClientExe)) File.Delete(TargetClientExe); } catch { }
            try
            {
                string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                string lnk = System.IO.Path.Combine(desktop, "Skycord.lnk");
                if (File.Exists(lnk)) File.Delete(lnk);
                if (includePhoenixShortcut)
                {
                    string phLnk = System.IO.Path.Combine(desktop, "Discord Phoenix.lnk");
                    if (File.Exists(phLnk)) File.Delete(phLnk);
                }
                string startDir = System.IO.Path.Combine(AppData, "Microsoft", "Windows", "Start Menu", "Programs", "Skycord");
                if (Directory.Exists(startDir)) Directory.Delete(startDir, true);
            }
            catch { }
        }

        private static void LaunchSkycordClient()
        {
            try
            {
                if (File.Exists(TargetClientExe))
                {
                    Process.Start(new ProcessStartInfo(TargetClientExe) { UseShellExecute = true, WorkingDirectory = TargetRoot });
                }
            }
            catch (Exception ex) { Log("Failed to launch Skycord Client: " + ex.Message); }
        }

        private static Tuple<int, int, int, int, int> ExtractSkycordZip(string zipPath, bool preserveUser, double startPct, double spanPct)
        {
            int total = 0, plugins = 0, core = 0, themes = 0, assets = 0;
            string rootFull = System.IO.Path.GetFullPath(TargetRoot);
            if (!rootFull.EndsWith("\\")) rootFull += "\\";

            var skipRootDirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                ".git", ".agents", ".github", "server", "tests", "logs", "inbox", "node_modules", "cursor", "desktop", "mobile", "docs", "installer"
            };
            var skipRootFiles = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                ".gitignore", ".gitattributes", "agents.md", "config.json", "resources.json", "skycord-installer.exe"
            };
            var preserveFiles = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                "config.json", "resources.json",
                "data/folders.json", "data/update.json", "data/client-auth.bin", "data/blxvol.dll", "data/blxvol.v2.dll",
                "themes/urls.json"
            };

            using (var archive = ZipFile.OpenRead(zipPath))
            {
                var entries = archive.Entries.Where(e => !string.IsNullOrEmpty(e.Name)).ToList();
                int idx = 0;
                foreach (var entry in entries)
                {
                    idx++;
                    string fullNorm = entry.FullName.Replace('\\', '/');
                    int slash = fullNorm.IndexOf('/');
                    if (slash < 0 || slash == fullNorm.Length - 1) continue;
                    string rel = fullNorm.Substring(slash + 1);
                    if (string.IsNullOrWhiteSpace(rel) || rel.Contains("..")) continue;

                    string[] segs = rel.Split('/');
                    string top = segs[0];
                    if (segs.Length > 1 && skipRootDirs.Contains(top)) continue;
                    if (segs.Length == 1 && skipRootFiles.Contains(top)) continue;
                    if (top.Equals("themes", StringComparison.OrdinalIgnoreCase) && segs.Length > 1 && segs[1].StartsWith(".")) continue;

                    string destPath = System.IO.Path.GetFullPath(System.IO.Path.Combine(TargetRoot, rel.Replace('/', '\\')));
                    if (!destPath.StartsWith(rootFull, StringComparison.OrdinalIgnoreCase)) continue; // Zip-Slip guard

                    if (preserveUser && preserveFiles.Contains(rel) && File.Exists(destPath)) continue;

                    Directory.CreateDirectory(System.IO.Path.GetDirectoryName(destPath));
                    try
                    {
                        entry.ExtractToFile(destPath, true);
                        total++;
                        if (top.Equals("plugins", StringComparison.OrdinalIgnoreCase) && rel.EndsWith(".js", StringComparison.OrdinalIgnoreCase)) plugins++;
                        else if (top.Equals("data", StringComparison.OrdinalIgnoreCase)) core++;
                        else if (top.Equals("themes", StringComparison.OrdinalIgnoreCase)) themes++;
                        else if (top.Equals("assets", StringComparison.OrdinalIgnoreCase)) assets++;
                    }
                    catch (Exception ex)
                    {
                        Log("Skipped locked file " + rel + ": " + ex.Message);
                    }

                    if ((idx % 12) == 0 || idx == entries.Count)
                    {
                        double frac = (double)idx / Math.Max(1, entries.Count);
                        SetProgress(startPct + frac * spanPct, TF("prog_extract_n", idx, entries.Count));
                    }
                }
            }
            return Tuple.Create(total, plugins, core, themes, assets);
        }

        private static void MigrateLegacyUserData()
        {
            if (!Directory.Exists(LegacyBeecord)) return;
            Action<string, string> copyIfMissing = (src, dst) =>
            {
                try
                {
                    if (File.Exists(src) && !File.Exists(dst))
                    {
                        Directory.CreateDirectory(System.IO.Path.GetDirectoryName(dst));
                        File.Copy(src, dst, false);
                    }
                }
                catch { }
            };
            copyIfMissing(System.IO.Path.Combine(LegacyBeecord, "config.json"), System.IO.Path.Combine(TargetRoot, "config.json"));
            copyIfMissing(System.IO.Path.Combine(LegacyBeecord, "data", "folders.json"), System.IO.Path.Combine(TargetData, "folders.json"));
            string oldThemes = System.IO.Path.Combine(LegacyBeecord, "themes");
            if (Directory.Exists(oldThemes))
            {
                foreach (var f in Directory.GetFiles(oldThemes))
                {
                    string n = System.IO.Path.GetFileName(f);
                    if (n.EndsWith(".css", StringComparison.OrdinalIgnoreCase) || n.Equals("urls.json", StringComparison.OrdinalIgnoreCase))
                        copyIfMissing(f, System.IO.Path.Combine(TargetThemes, n));
                }
            }
        }

        private static bool HasAnyMarker(string txt)
        {
            if (string.IsNullOrEmpty(txt)) return false;
            if (txt.StartsWith(MARKER)) return true;
            return LEGACY_MARKERS.Any(m => txt.StartsWith(m));
        }

        private static void CleanLegacyAndVencord(DiscordInstall d)
        {
            try
            {
                foreach (var app in Directory.GetDirectories(d.Dir, "app-*"))
                {
                    string res = System.IO.Path.Combine(app, "resources");
                    string asarBak = System.IO.Path.Combine(res, "_app.asar");
                    string appDir = System.IO.Path.Combine(res, "app");
                    string idx = System.IO.Path.Combine(appDir, "index.js");
                    if (File.Exists(asarBak) && File.Exists(idx))
                    {
                        string content = File.ReadAllText(idx);
                        if (Regex.IsMatch(content, "vencord|patcher\\.js", RegexOptions.IgnoreCase))
                        {
                            Directory.Delete(appDir, true);
                            string asar = System.IO.Path.Combine(res, "app.asar");
                            if (!File.Exists(asar)) File.Move(asarBak, asar);
                            Log("Removed conflicting legacy mod from " + System.IO.Path.GetFileName(app));
                        }
                    }
                }
            }
            catch { }

            foreach (var file in d.CoreIndexFiles)
            {
                foreach (var suf in new[] { ".fakecord.bak", ".blxstncord.bak", ".beecord.bak" })
                {
                    string bak = file + suf;
                    if (!File.Exists(bak)) continue;
                    try { File.Copy(bak, file, true); File.Delete(bak); } catch { }
                }
            }
        }

        private static void PatchDiscordCore(DiscordInstall d)
        {
            string loaderPath = System.IO.Path.Combine(TargetData, "loader.js");
            if (!File.Exists(loaderPath)) throw new Exception("loader.js was not found after extraction.");

            string file = d.CoreIndexFiles[0];
            string bak = file + ".skycord.bak";
            string original = File.ReadAllText(file, Encoding.UTF8);

            if (HasAnyMarker(original))
            {
                bool restored = false;
                foreach (var suf in new[] { ".skycord.bak", ".beecord.bak", ".blxstncord.bak", ".fakecord.bak" })
                {
                    string b = file + suf;
                    if (File.Exists(b)) { original = File.ReadAllText(b, Encoding.UTF8); restored = true; break; }
                }
                if (!restored || HasAnyMarker(original)) original = "module.exports = require('./core.asar');\n";
                if (!File.Exists(bak)) File.WriteAllText(bak, original, Encoding.UTF8);
            }
            else
            {
                File.WriteAllText(bak, original, Encoding.UTF8);
            }

            string escapedLoader = loaderPath.Replace("\\", "\\\\").Replace("\"", "\\\"");
            string patched = MARKER + "\nrequire(\"" + escapedLoader + "\");\n" + original;
            File.WriteAllText(file, patched, new UTF8Encoding(false));
            Log("Patched " + file);

            EnsureElectronDistribution(d);
        }

        private static void EnsureElectronDistribution(DiscordInstall d)
        {
            try
            {
                string lsPath = System.IO.Path.Combine(d.Dir, "launcher_settings.toml");
                if (!File.Exists(lsPath)) return;
                string txt = File.ReadAllText(lsPath, Encoding.UTF8);
                if (!Regex.IsMatch(txt, @"distribution\s*=\s*""phoenix""", RegexOptions.IgnoreCase)) return;

                string bak = lsPath + ".skycord.bak";
                if (!File.Exists(bak)) File.WriteAllText(bak, txt, new UTF8Encoding(false));

                string next = Regex.Replace(txt, @"distribution\s*=\s*""phoenix""", "distribution = \"app\"", RegexOptions.IgnoreCase);
                next = Regex.Replace(next, @"(?m)^\s*phoenix_retry\s*=.*\r?\n?", "");
                File.WriteAllText(lsPath, next.TrimEnd() + "\r\n", new UTF8Encoding(false));
                Log("Discord Phoenix detected in launcher_settings.toml — switched launcher to Classic Electron (distribution = \"app\") so Skycord loads natively.");
            }
            catch (Exception ex) { Log("Note: could not adjust launcher_settings.toml: " + ex.Message); }
        }

        private static void RestoreElectronDistribution(DiscordInstall d)
        {
            try
            {
                string lsPath = System.IO.Path.Combine(d.Dir, "launcher_settings.toml");
                string bak = lsPath + ".skycord.bak";
                if (File.Exists(bak))
                {
                    File.Copy(bak, lsPath, true);
                    try { File.Delete(bak); } catch { }
                    Log("Restored original launcher_settings.toml.");
                }
            }
            catch { }
        }

        private static List<string> FindDiscordIconFiles(DiscordInstall d)
        {
            var outList = new List<string>();
            try
            {
                string rootIco = System.IO.Path.Combine(d.Dir, "app.ico");
                if (File.Exists(rootIco)) outList.Add(rootIco);
                foreach (var sub in Directory.GetDirectories(d.Dir))
                {
                    string name = System.IO.Path.GetFileName(sub);
                    if (!Regex.IsMatch(name, "^(app|phoenix)-", RegexOptions.IgnoreCase)) continue;
                    string p = System.IO.Path.Combine(sub, "app.ico");
                    if (File.Exists(p)) outList.Add(p);
                }
            }
            catch { }
            return outList;
        }

        [DllImport("shell32.dll")]
        private static extern void SHChangeNotify(int wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);

        private static void SetShortcutIcons(string iconLocation)
        {
            object shell = null;
            try
            {
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) return;
                shell = Activator.CreateInstance(shellType);

                string[] dirs =
                {
                    Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                    System.IO.Path.Combine(AppData, "Microsoft", "Windows", "Start Menu", "Programs", "Discord Inc"),
                    System.IO.Path.Combine(AppData, "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar")
                };

                foreach (var dir in dirs)
                {
                    if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) continue;
                    string[] links;
                    try { links = Directory.GetFiles(dir, "*.lnk"); }
                    catch { continue; }

                    foreach (var lnk in links)
                    {
                        string baseName = System.IO.Path.GetFileNameWithoutExtension(lnk) ?? "";
                        if (!baseName.StartsWith("Discord", StringComparison.OrdinalIgnoreCase)) continue;
                        object sc = null;
                        try
                        {
                            sc = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnk });
                            if (sc != null)
                            {
                                sc.GetType().InvokeMember("IconLocation", BindingFlags.SetProperty, null, sc, new object[] { iconLocation });
                                sc.GetType().InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
                            }
                        }
                        catch { }
                        finally
                        {
                            if (sc != null) { try { Marshal.FinalReleaseComObject(sc); } catch { } }
                        }
                    }
                }

                // Notify Windows Explorer to refresh cached shortcut icons natively
                SHChangeNotify(0x08000000, 0x0000, IntPtr.Zero, IntPtr.Zero);
            }
            catch { }
            finally
            {
                if (shell != null) { try { Marshal.FinalReleaseComObject(shell); } catch { } }
            }
        }

        private static void ApplyDiscordIcons(DiscordInstall d)
        {
            string srcIco = System.IO.Path.Combine(TargetAssets, "skycord.ico");
            if (!File.Exists(srcIco)) return;
            byte[] buf = File.ReadAllBytes(srcIco);
            foreach (var ico in FindDiscordIconFiles(d))
            {
                try
                {
                    string bak = ico + ".skycord.bak";
                    if (!File.Exists(bak))
                    {
                        byte[] cur = File.ReadAllBytes(ico);
                        if (!cur.SequenceEqual(buf)) File.WriteAllBytes(bak, cur);
                    }
                    File.WriteAllBytes(ico, buf);
                }
                catch { }
            }
            SetShortcutIcons(srcIco + ",0");
            Log("Applied Skycord icon to Discord & shortcuts.");
        }

        private static void RestoreDiscordIcons(DiscordInstall d)
        {
            foreach (var ico in FindDiscordIconFiles(d))
            {
                try
                {
                    string bak = ico + ".skycord.bak";
                    if (File.Exists(bak)) { File.Copy(bak, ico, true); File.Delete(bak); }
                }
                catch { }
            }
            string defIco = System.IO.Path.Combine(d.Dir, "app.ico");
            SetShortcutIcons((File.Exists(defIco) ? defIco : System.IO.Path.Combine(d.Dir, "Update.exe")) + ",0");
        }

        private static void StopWatcher()
        {
            try
            {
                string pidFile = System.IO.Path.Combine(TargetLogs, "watcher.pid");
                if (File.Exists(pidFile))
                {
                    int pid;
                    if (int.TryParse((File.ReadAllText(pidFile) ?? "").Trim(), out pid) && pid > 0)
                    {
                        try
                        {
                            using (var proc = Process.GetProcessById(pid))
                            {
                                if (proc != null && !proc.HasExited &&
                                    proc.ProcessName.Equals("node", StringComparison.OrdinalIgnoreCase))
                                {
                                    proc.Kill();
                                    proc.WaitForExit(3000);
                                }
                            }
                        }
                        catch { }
                    }
                    try { File.Delete(pidFile); } catch { }
                }
            }
            catch { }
        }

        private static void InstallWatcher()
        {
            StopWatcher();
            string watcher = System.IO.Path.Combine(TargetData, "watcher.js");
            if (_nodeExe == null || !File.Exists(watcher)) return;

            // Remove any legacy .vbs startup entries (loader.js automatically keeps watcher.js running)
            try
            {
                string startupDir = System.IO.Path.Combine(AppData, "Microsoft", "Windows", "Start Menu", "Programs", "Startup");
                foreach (var old in new[] { "skycord-updater.vbs", "beecord-updater.vbs", "blxstncord-updater.vbs", "fakecord-updater.vbs" })
                {
                    string p = System.IO.Path.Combine(startupDir, old);
                    if (File.Exists(p)) { try { File.Delete(p); } catch { } }
                }
            }
            catch { }

            try
            {
                Process.Start(new ProcessStartInfo(_nodeExe, "\"" + watcher + "\"")
                {
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                });
                Log("Auto-updater watcher active.");
            }
            catch { }
        }

        private static void RemoveWatcher()
        {
            StopWatcher();
            string startupDir = System.IO.Path.Combine(AppData, "Microsoft", "Windows", "Start Menu", "Programs", "Startup");
            foreach (var f in new[] { "skycord-updater.vbs", "beecord-updater.vbs", "blxstncord-updater.vbs", "fakecord-updater.vbs" })
            {
                try { File.Delete(System.IO.Path.Combine(startupDir, f)); } catch { }
            }
        }

        private static bool IsProcessRunning(string exeName)
        {
            string procName = System.IO.Path.GetFileNameWithoutExtension(exeName);
            try { return Process.GetProcessesByName(procName).Length > 0; }
            catch { return false; }
        }

        private static void StopProcessByExe(string exeName)
        {
            string procName = System.IO.Path.GetFileNameWithoutExtension(exeName);
            try
            {
                var procs = Process.GetProcessesByName(procName);
                foreach (var p in procs)
                {
                    try { p.CloseMainWindow(); } catch { }
                }
                Thread.Sleep(600);
                foreach (var p in Process.GetProcessesByName(procName))
                {
                    try
                    {
                        if (!p.HasExited)
                        {
                            p.Kill();
                            p.WaitForExit(3000);
                        }
                    }
                    catch { }
                    finally { try { p.Dispose(); } catch { } }
                }
                foreach (var p in procs) { try { p.Dispose(); } catch { } }
            }
            catch { }
        }

        private static void LaunchDiscord(DiscordInstall d)
        {
            try
            {
                string rootLauncher = System.IO.Path.Combine(d.Dir, d.ExeName);
                string lsPath = System.IO.Path.Combine(d.Dir, "launcher_settings.toml");
                if (File.Exists(rootLauncher) && File.Exists(lsPath))
                {
                    Process.Start(new ProcessStartInfo(rootLauncher, "--distribution=app")
                    {
                        UseShellExecute = false,
                        CreateNoWindow = true
                    });
                    return;
                }
                string upd = System.IO.Path.Combine(d.Dir, "Update.exe");
                if (File.Exists(upd))
                {
                    Process.Start(new ProcessStartInfo(upd, "--processStart " + d.ExeName)
                    {
                        UseShellExecute = false,
                        CreateNoWindow = true
                    });
                    return;
                }
                string exe = System.IO.Path.Combine(d.LatestApp, d.ExeName);
                if (File.Exists(exe)) Process.Start(exe);
            }
            catch (Exception ex) { Log("Launch failed: " + ex.Message); }
        }

        private static void RestartDiscord(DiscordInstall d)
        {
            if (IsProcessRunning(d.ExeName))
            {
                Log("Closing running " + d.Name + "...");
                StopProcessByExe(d.ExeName);
                for (int i = 0; i < 16 && IsProcessRunning(d.ExeName); i++) Thread.Sleep(350);
                Thread.Sleep(900);
            }
            Log("Launching " + d.Name + "...");
            LaunchDiscord(d);
            for (int i = 0; i < 16; i++)
            {
                Thread.Sleep(500);
                if (IsProcessRunning(d.ExeName)) { Log(d.Name + " restarted cleanly."); return; }
            }
        }

        // ==================== UNINSTALL ====================
        private static async Task RunUninstallAsync()
        {
            if (_busy) return;
            var target = SelectedTarget() ?? new InstallTarget { Kind = "all" };
            bool isAll = target.Kind == "all";
            bool isClientOnly = target.Kind == "client";

            string confirmMsg = isAll
                ? T("uninst_confirm_all")
                : (isClientOnly ? T("uninst_confirm_client") : TF("uninst_confirm", target.Discord != null ? target.Discord.Name : "Discord"));

            var ans = MessageBox.Show(confirmMsg, T("uninst_title"), MessageBoxButton.YesNo, MessageBoxImage.Question);
            if (ans != MessageBoxResult.Yes) return;

            bool autoRestart = _chkRestart.IsChecked == true;
            SetBusy(true);
            SetStatusPill(T("pill_uninstalling"), "#FF9CA4", "#291418", "#612A34");
            SetProgress(20, T("prog_uninst_start"));
            Log("------------------------------------------------------");

            try
            {
                await Task.Run(() =>
                {
                    if (isAll || isClientOnly)
                    {
                        Log("Removing Skycord Client (Skycord.exe) & shortcuts...");
                        RemoveSkycordClientFiles(isAll);
                    }

                    var toRestore = new List<DiscordInstall>();
                    if (isAll) toRestore.AddRange(_discords);
                    else if (!isClientOnly && target.Discord != null) toRestore.Add(target.Discord);

                    if (toRestore.Count > 0)
                    {
                        RemoveWatcher();
                        int restored = 0;
                        foreach (var d in toRestore)
                        {
                            Log("Uninstalling Skycord from " + d.Name + "...");
                            RestoreDiscordIcons(d);
                            RestoreElectronDistribution(d);
                            foreach (var file in d.CoreIndexFiles)
                            {
                                string bak = file + ".skycord.bak";
                                if (File.Exists(bak))
                                {
                                    File.Copy(bak, file, true);
                                    try { File.Delete(bak); } catch { }
                                    restored++;
                                }
                                else if (File.Exists(file))
                                {
                                    string cur = File.ReadAllText(file, Encoding.UTF8);
                                    if (HasAnyMarker(cur))
                                    {
                                        File.WriteAllText(file, "module.exports = require('./core.asar');\n", new UTF8Encoding(false));
                                        restored++;
                                    }
                                }
                            }
                        }
                        Log(restored > 0 ? ("Restored " + restored + " Discord core file(s).") : "No Skycord patch found on this Discord build.");
                        SetProgress(75, T("prog_uninst_clean"));
                        if (autoRestart && IsProcessRunning(toRestore[0].ExeName)) RestartDiscord(toRestore[0]);
                    }
                    else
                    {
                        SetProgress(75, T("prog_uninst_clean"));
                    }

                    SetProgress(100, T("prog_uninst_done"));
                    SetStatusPill(T("pill_restored"), "#6FE0A0", "#0E2017", "#215038");
                });
                RefreshEnvironment(true);
                SetStep(0, "done"); SetStep(1, "idle"); SetStep(2, "idle"); SetStep(3, "idle");
            }
            catch (Exception ex)
            {
                Log("Uninstall error: " + ex.Message);
                SetStatusPill(T("pill_error"), "#FF9CA4", "#291418", "#612A34");
            }
            finally { SetBusy(false); }
        }

        private static void ShowSkycordLog()
        {
            string logPath = System.IO.Path.Combine(TargetLogs, "log.txt");
            if (!File.Exists(logPath))
            {
                Log("No Discord log found yet at " + logPath);
                return;
            }
            try
            {
                var lines = File.ReadAllLines(logPath);
                var tail = lines.Skip(Math.Max(0, lines.Length - 45));
                _logBox.Text = "=== " + logPath + " (last 45 lines) ===\r\n" + string.Join("\r\n", tail);
                _logBox.ScrollToEnd();
            }
            catch (Exception ex) { Log("Cannot read log.txt: " + ex.Message); }
        }
    }
}
