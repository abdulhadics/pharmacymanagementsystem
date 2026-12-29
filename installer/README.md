# One-file installer

`PharmacySetup.exe` installs everything on a Windows 10/11 (64-bit) PC: the app, Node.js and PostgreSQL.
The client only double-clicks it and chooses an admin password.

**Build it:** GitHub → Actions → **Windows installer** → Run workflow. It also runs when the app changes on `main`.
The workflow installs the setup file on a real Windows machine, makes a bill, restores a backup, restarts, updates
and uninstalls it. Only if all of that works is `PharmacySetup` offered for download on the run's page.

| File | What it does |
| --- | --- |
| `pms.mjs` | Runs PostgreSQL and the app in the background; creates and updates the database |
| `service.ps1` | Starts it with Windows, protects the data folder, opens port 3000 to the shop network |
| `open.cmd` | What the desktop icon runs |
| `setup.iss` | The setup wizard (Inno Setup) |
| `build.mjs` / `check.mjs` | Collects the files / tests an installed copy in a browser |

- **Data:** `C:\ProgramData\PharmacyPMS`. Updating and uninstalling never delete it.
- **Update a shop:** run the newer `PharmacySetup.exe` over the old one. It backs up before changing the database.
- **Something wrong:** see `logs\pms.log` and `install.log` in the data folder.
- **Cloud backup:** add `"env": { "CLOUD_BACKUP_BUCKET": "...", ... }` to `config.json` in the data folder and restart the PC.
