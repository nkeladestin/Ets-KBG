// Lanceur Windows de l'application Ets KBG (modèle DNK HOLDINGS).
// Compilé par « INSTALLER - creer Ets KBG.exe.bat » avec le compilateur C# fourni par Windows.
//  - démarre le serveur Node.js (server.js) sans fenêtre noire ;
//  - ouvre l'application dans une fenêtre dédiée (Microsoft Edge en mode application,
//    impression directe du reçu sur l'imprimante par défaut) ;
//  - icône près de l'horloge : Ouvrir / Ouvrir dans le navigateur / Dossier des données / Quitter.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net.Sockets;
using System.Threading;
using System.Windows.Forms;

static class Lanceur
{
    static Process node;
    const int PORT = 3860;
    static readonly string URL = "http://localhost:" + PORT;

    static string TrouverNode()
    {
        // 1. Node.js fourni avec l'application (aucune installation nécessaire)
        string fourni = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "runtime\\node.exe");
        if (File.Exists(fourni)) return fourni;
        // 2. Node.js installé sur le PC
        string[] candidats = {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs\\node.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs\\node.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs\\nodejs\\node.exe")
        };
        foreach (string c in candidats) if (File.Exists(c)) return c;
        return "node"; // via le PATH
    }

    static string TrouverEdge()
    {
        string[] candidats = {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft\\Edge\\Application\\msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft\\Edge\\Application\\msedge.exe")
        };
        foreach (string c in candidats) if (File.Exists(c)) return c;
        return null;
    }

    static bool ServeurPret()
    {
        try { using (TcpClient c = new TcpClient()) { c.Connect("127.0.0.1", PORT); return true; } }
        catch { return false; }
    }

    // Arrête le serveur et ses processus enfants (lien Internet cloudflared)
    static void ArreterServeur()
    {
        try
        {
            if (node != null && !node.HasExited)
            {
                ProcessStartInfo k = new ProcessStartInfo("taskkill", "/T /F /PID " + node.Id);
                k.CreateNoWindow = true; k.UseShellExecute = false;
                Process.Start(k).WaitForExit(5000);
            }
        }
        catch { try { node.Kill(); } catch { } }
    }

    static void OuvrirNavigateur() { try { Process.Start(URL); } catch { } }

    // Fenêtre « application » : sans barre d'adresse, impression directe (--kiosk-printing)
    static void OuvrirFenetre()
    {
        string edge = TrouverEdge();
        if (edge == null) { OuvrirNavigateur(); return; }
        string profil = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "EtsKBG\\fenetre");
        try
        {
            Directory.CreateDirectory(profil);
            ProcessStartInfo psi = new ProcessStartInfo(edge,
                "--app=" + URL + " --user-data-dir=\"" + profil + "\" --kiosk-printing --no-first-run --no-default-browser-check --start-maximized");
            psi.UseShellExecute = false;
            Process.Start(psi);
        }
        catch { OuvrirNavigateur(); }
    }

    [STAThread]
    static void Main()
    {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        if (ServeurPret()) { OuvrirFenetre(); return; }

        ProcessStartInfo psi = new ProcessStartInfo(TrouverNode(), "\"" + Path.Combine(dir, "server.js") + "\"");
        psi.WorkingDirectory = dir;
        psi.CreateNoWindow = true;
        psi.UseShellExecute = false;
        try { node = Process.Start(psi); }
        catch (Exception e)
        {
            MessageBox.Show("Node.js est introuvable (dossier runtime absent).\n\nRetéléchargez Ets KBG complet, ou installez Node.js (version LTS) depuis https://nodejs.org puis relancez Ets KBG.\n\nDétail : " + e.Message,
                "Ets KBG", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }

        // Attendre que le serveur réponde (15 s au maximum)
        for (int i = 0; i < 60 && !ServeurPret(); i++)
        {
            if (node.HasExited) break;
            Thread.Sleep(250);
        }
        if (node.HasExited || !ServeurPret())
        {
            MessageBox.Show("Le serveur Ets KBG n'a pas pu démarrer.\n\nLancez « Lancer Ets KBG (secours).bat » pour voir le message d'erreur.",
                "Ets KBG", MessageBoxButtons.OK, MessageBoxIcon.Error);
            ArreterServeur();
            return;
        }
        OuvrirFenetre();

        NotifyIcon icone = new NotifyIcon();
        try { icone.Icon = new Icon(Path.Combine(dir, "app\\kbg.ico")); } catch { icone.Icon = SystemIcons.Application; }
        icone.Text = "Ets KBG - Gestion de la boutique (en marche)";
        ContextMenu menu = new ContextMenu();
        menu.MenuItems.Add("Ouvrir Ets KBG", delegate { OuvrirFenetre(); });
        menu.MenuItems.Add("Ouvrir dans le navigateur (choix de l'imprimante)", delegate { OuvrirNavigateur(); });
        menu.MenuItems.Add("Ouvrir le dossier des données", delegate
        {
            try { Process.Start(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "Ets KBG")); } catch { }
        });
        menu.MenuItems.Add("-");
        menu.MenuItems.Add("Quitter (arrêter le serveur)", delegate
        {
            ArreterServeur();
            icone.Visible = false;
            Application.Exit();
        });
        icone.ContextMenu = menu;
        icone.DoubleClick += delegate { OuvrirFenetre(); };
        icone.Visible = true;
        icone.ShowBalloonTip(3000, "Ets KBG", "L'application est lancée. Clic droit sur cette icône pour l'ouvrir ou la quitter.", ToolTipIcon.Info);

        node.EnableRaisingEvents = true;
        node.Exited += delegate { icone.Visible = false; Application.Exit(); };
        Application.Run();
    }
}
