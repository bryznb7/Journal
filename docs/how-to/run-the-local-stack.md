# Run the local stack

Use this guide to start, stop and change the Nowment stack on your own computer.
If you have never started it, follow [Set up Nowment locally](../tutorials/set-up-nowment-locally.md) first.

## Start

Double-click `start.cmd`, or run `npm start`, with Docker Desktop running.
It stops the containers of the older `daybook-local` project if there are any, then builds and starts the `nowment-self` project and opens <http://127.0.0.1:4318/>.
On a PC whose data is still in the `daybook-self` stack, it starts nothing and asks for the data move first; follow [Move the PC to the Nowment names](move-the-pc-to-the-nowment-names.md).
It deletes neither the older project's PostgreSQL volume nor the ignored `data/` backups.

## Update to a new release

1. [Make a backup now](back-up-the-local-database.md#make-a-backup-now), and go on only when the last line of `data/backups/backup.log` says `OK`.
2. In PowerShell, from the folder of the main checkout, switch to the release's tag, such as `v1.2.0`:

   ```powershell
   git fetch --tags
   git checkout v1.2.0
   ```

3. Run `start.cmd`.
   It builds the release and applies its migrations.
4. Check that you can open a recent day and a day with a photo, and that a new line saves.

## Come back after a restart

1. In Docker Desktop, open **Settings**, then **General**, and turn on **Start Docker Desktop when you sign in to your computer**.
2. Start the stack once with `start.cmd`.

After Docker Desktop or the computer restarts, the stack then starts again when you sign in to Windows, and answers within about a minute.
A stack you stopped stays stopped, until you run `start.cmd` again.

## Read account mail

Open Mailpit at <http://127.0.0.1:8025/>.
It holds every verification, password reset and email-change message, and delivers none of them.

## Stop without deleting data

```powershell
& "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe" compose -p nowment-self -f deploy/compose.yaml -f deploy/compose.self.yaml stop
```

## Change the port

1. Copy `deploy/.env.example` to `deploy/.env`, if it does not exist yet, and set `NOWMENT_PORT` in it.
2. Change `NOWMENT_ORIGIN` with it: it must match the address in the browser, port included.
3. Start the stack again.
   `start.cmd` always opens the default port 4318, so open your own port by hand.

## Change the database password

PostgreSQL reads `POSTGRES_PASSWORD` only when it creates an empty volume.
On a stack that has run before, change the password in the database first, or the API can no longer connect.

1. With the stack running, open a database prompt:

   ```powershell
   & "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe" compose -p nowment-self -f deploy/compose.yaml -f deploy/compose.self.yaml exec db psql -U nowment -d nowment
   ```

2. Run `\password nowment`, type the new password twice, then leave with `\q`.
3. Copy `deploy/.env.example` to `deploy/.env`, if it does not exist yet, and set `POSTGRES_PASSWORD` to the same password.
4. Start the stack again.

## Where the data is

The active database is in Docker's `nowment-self_nowment-postgres` volume.
The ignored `data/` files, and a separate `daybook-local` volume where one still exists, are read-only archives that the app does not use.
To keep a copy of everything, [back up the local database](back-up-the-local-database.md).
