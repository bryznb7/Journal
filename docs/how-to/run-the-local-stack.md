# Run the local stack

Use this guide to start, stop and change the Nowment stack on your own computer.
If you have never started it, follow [Set up Nowment locally](../tutorials/set-up-nowment-locally.md) first.

## Start

Double-click `start.cmd`, or run `npm start`, with Docker Desktop running.
It stops the containers of the older `daybook-local` project if there are any, then builds and starts the `daybook-self` project and opens <http://127.0.0.1:4318/>.
It deletes neither the older project's PostgreSQL volume nor the ignored `data/` backups.

## Read account mail

Open Mailpit at <http://127.0.0.1:8025/>.
It holds every verification, password reset and email-change message, and delivers none of them.

## Stop without deleting data

```powershell
& "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe" compose -p daybook-self -f deploy/compose.yaml stop
```

## Change the port or the database password

1. Copy `deploy/.env.example` to `deploy/.env`, if it does not exist yet, and edit it.
2. When you change the port, change `DAYBOOK_ORIGIN` too: it must match the address in the browser, port included.
3. Start the stack again.
   `start.cmd` always opens the default port 4318, so open your own port by hand.

## Where the data is

The active database is in Docker's `daybook-self_daybook-postgres` volume.
The ignored `data/` files, and a separate `daybook-local` volume where one still exists, are read-only archives that the app does not use.
To keep a copy of everything, [back up the local database](back-up-the-local-database.md).
