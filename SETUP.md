# かんたんPC診断の起動方法

Windows に Python を用意してください。開発環境では Python 3.14 を使用しています。PowerShell でこのフォルダを開き、初回だけ次のコマンドを実行します。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

インストール後に `かんたんPC診断.bat` を開くと、既定のブラウザーに診断画面が表示されます。終了するときはバッチファイルのウィンドウを閉じます。
