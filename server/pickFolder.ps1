# Shows the Windows folder picker and prints the chosen path, or nothing when cancelled.
# Input comes from environment variables, which need no quoting:
# PICK_START (Downloads when empty), PICK_TITLE, PICK_BUTTON, and PICK_FILES with PICK_NAME to show the zips.
# The Windows folder dialog never shows files. To show the zips, a file dialog is used instead: PICK_NAME fills
# its name box, so that the button works without choosing a file, and only the folder of the answer is kept.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;

public static class FolderPicker {
  [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")] class FileOpenDialog { }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct FileType { [MarshalAs(UnmanagedType.LPWStr)] public string Name; [MarshalAs(UnmanagedType.LPWStr)] public string Pattern; }

  // Methods are found by position: the unused ones only hold their place.
  [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileDialog {
    [PreserveSig] int Show(IntPtr owner);
    void SetFileTypes(uint count, [MarshalAs(UnmanagedType.LPArray)] FileType[] types);
    void SetFileTypeIndex(); void GetFileTypeIndex(); void Advise(); void Unadvise();
    void SetOptions(uint options);
    void GetOptions(out uint options);
    void SetDefaultFolder(IShellItem item);
    void SetFolder(IShellItem item);
    void GetFolder(); void GetCurrentSelection(); 
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
    void GetFileName();
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
    void SetFileNameLabel();
    void GetResult(out IShellItem item);
  }
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(); void GetParent();
    void GetDisplayName(uint form, [MarshalAs(UnmanagedType.LPWStr)] out string name);
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr context, [In] ref Guid id, out IShellItem item);

  public static string Pick(IntPtr owner, string start, string title, string button, string files, string name) {
    var dialog = (IFileDialog)new FileOpenDialog();
    uint options;
    dialog.GetOptions(out options);
    bool showFiles = !string.IsNullOrEmpty(files);
    if (showFiles) {
      // On the file system, any name accepted, existing folder, nothing added to the recent files.
      dialog.SetOptions((options & ~0x1000u) | 0x40 | 0x100 | 0x800 | 0x2000000);
      dialog.SetFileTypes(1, new[] { new FileType { Name = files, Pattern = "*.zip" } });
      dialog.SetFileName(name);
    } else dialog.SetOptions(options | 0x20 | 0x40); // folders only, on the file system
    dialog.SetTitle(title);
    dialog.SetOkButtonLabel(button);
    try {
      var id = typeof(IShellItem).GUID;
      IShellItem folder;
      SHCreateItemFromParsingName(start, IntPtr.Zero, ref id, out folder);
      dialog.SetFolder(folder);
    } catch { } // the last folder may be gone: Windows then picks its own
    if (dialog.Show(owner) != 0) return null;
    IShellItem result;
    dialog.GetResult(out result);
    string path;
    result.GetDisplayName(0x80058000, out path);
    return showFiles && !System.IO.Directory.Exists(path) ? System.IO.Path.GetDirectoryName(path) : path;
  }
}
'@
# An invisible window kept on top: without it the picker could open behind the browser.
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0; StartPosition = 'CenterScreen'; Size = '1,1' }
$owner.Show()
$owner.Activate()
$start = $env:PICK_START
if (-not $start) { $start = (New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path }
$path = [FolderPicker]::Pick($owner.Handle, $start, $env:PICK_TITLE, $env:PICK_BUTTON, $env:PICK_FILES, $env:PICK_NAME)
$owner.Close()
if ($path) { [Console]::Out.Write($path) }
