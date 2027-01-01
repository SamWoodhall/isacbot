using System; using System.Runtime.InteropServices; using System.Runtime.InteropServices.WindowsRuntime; using System.Windows.Forms; using Windows.Media;
// A tiny stand-in for Spotify: shows a song in Windows' media controls and obeys them. Used only by the tests.
[ComImport, Guid("ddb0472d-c911-4a1f-86d9-dc3d71a95f5a"), InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
interface IInterop { SystemMediaTransportControls GetForWindow(IntPtr w, [In] ref Guid id); }
class P { static int track = 1; static SystemMediaTransportControls c;
  static void Show() { var d = c.DisplayUpdater; d.Type = MediaPlaybackType.Music; d.MusicProperties.Title = "Track " + track; d.MusicProperties.Artist = "Test Band"; d.Update(); }
  [STAThread] static void Main() { var f = new Form { Text = "player", Width = 200, Height = 100 }; f.Show();
    var i = (IInterop)WindowsRuntimeMarshal.GetActivationFactory(typeof(SystemMediaTransportControls)); var id = new Guid("99FA3FF4-1742-42A6-902E-087D41F965EC"); c = i.GetForWindow(f.Handle, ref id);
    c.IsEnabled = c.IsPlayEnabled = c.IsPauseEnabled = c.IsNextEnabled = c.IsPreviousEnabled = true; c.PlaybackStatus = MediaPlaybackStatus.Playing; Show();
    c.ButtonPressed += (s, e) => { if (e.Button == SystemMediaTransportControlsButton.Next) { track++; Show(); } else if (e.Button == SystemMediaTransportControlsButton.Previous) { track--; Show(); } else if (e.Button == SystemMediaTransportControlsButton.Pause) c.PlaybackStatus = MediaPlaybackStatus.Paused; else if (e.Button == SystemMediaTransportControlsButton.Play) c.PlaybackStatus = MediaPlaybackStatus.Playing; };
    Application.Run(f); } }
