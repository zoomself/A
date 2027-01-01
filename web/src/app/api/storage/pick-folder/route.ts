import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { guardApiRequest } from "@/lib/http/guard";

const execFileAsync = promisify(execFile);

export async function POST(request: Request) {
  const denied = guardApiRequest(request);
  if (denied) return denied;
  if (process.platform !== "win32") {
    return Response.json({ error: "当前系统请直接填写文件夹路径" }, { status: 400 });
  }
  const script = `
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
    $dialog.Description = '选择行情数据保存文件夹'
    $dialog.ShowNewFolderButton = $true
    if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
      [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
      Write-Output $dialog.SelectedPath
    }
  `;
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-STA", "-Command", script],
      { windowsHide: false, timeout: 120000 },
    );
    const folderPath = stdout.trim();
    if (!folderPath) return Response.json({ cancelled: true });
    return Response.json({ folderPath });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "无法打开文件夹选择" },
      { status: 500 },
    );
  }
}
