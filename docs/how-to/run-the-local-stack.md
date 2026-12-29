# Run the local stack

Use this guide to start, stop and change the Nowment stack on your own computer.
If you have never started it, follow [Set up Nowment locally](../tutorials/set-up-nowment-locally.md) first.

## Start

Double-click `start.cmd`, or run `npm start`, with Docker Desktop running.
It stops the containers of the older `daybook-local` project if there are any, then builds and starts the `daybook-self` project and opens <http://127.0.0.1:4318/>.
It deletes neither the older project's PostgreSQL volume nor the ignored `data/` backups.

## After a restart

Once `start.cmd` has started it, Nowment starts again by itself whenever Docker Desktop starts, after Docker Desktop or the computer restarts.
The API may restart a few times while the database starts; the site answers within about a minute.
Docker Desktop starts when you sign in to Windows only while **Start Docker Desktop when you sign in to your computer** is on in its **General** settings, so after a computer restart Nowment comes back when you sign in.
A stack you stopped stays stopped through a restart, until you run `start.cmd` again.

## Read account mail

Open Mailpit at <http://127.0.0.1:8025/>.
It holds every verification, password reset and email-change message, and delivers none of them.

## Stop without deleting data

```powershell
& "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe" compose -p daybook-self -f deploy/compose.yaml -f deploy/compose.self.yaml stop
```

## Change the port

1. Copy `deploy/.env.example` to `deploy/.env`, if it does not exist yet, and set `DAYBOOK_PORT` in it.
2. Change `DAYBOOK_ORIGIN` with it: it must match the address in the browser, port included.
3. Start the stack again.
   `start.cmd` always opens the default port 4318, so open your own port by hand.

## Change the database password

PostgreSQL reads `POSTGRES_PASSWORD` only when it creates an empty volume.
On a stack that has run before, change the password in the database first, or the API can no longer connect.

1. With the stack running, open a database prompt:

   ```powershell
   & "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe" compose -p daybook-self -f deploy/compose.yaml -f deploy/compose.self.yaml exec db psql -U daybook -d daybook
   ```

2. Run `\password daybook`, type the new password twice, then leave with `\q`.
3. Copy `deploy/.env.example` to `deploy/.env`, if it does not exist yet, and set `POSTGRES_PASSWORD` to the same password.
4. Start the stack again.

## Where the data is

The active database is in Docker's `daybook-self_daybook-postgres` volume.
The ignored `data/` files, and a separate `daybook-local` volume where one still exists, are read-only archives that the app does not use.
To keep a copy of everything, [back up the local database](back-up-the-local-database.md).
