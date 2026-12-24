# How releases stay compatible

A deploy replaces the API and the web server in seconds, but it does not replace the web code already running in people's browsers.
Someone who left Nowment open in a tab yesterday is still running yesterday's build, and it talks to today's API.
Nowment therefore has to treat two versions living side by side as the normal case and not as an accident.

## Expand first, contract later

Releases follow expand-then-contract: the new API must accept the previous web build's requests, and a contract step (dropping a column or table, removing a route or field) ships at least two releases and 30 days after its expand step.
In the first release, the old way and the new way both work.
In the later one, the old way goes, when few tabs that still need it can be left.
The same rule makes a rollback possible: the previous release still runs against a database that has only been added to.

## What an old tab meets

Open tabs keep running old web code, and the service worker gives them no new code, so an old tab can send a request the new API refuses (it shows "Not saved" and keeps the draft) or be forced to reload by Next on a missing chunk (untested).
A refused write is the case that matters most, because the words are the writer's.
So a write from a build that is too old gets a clear refusal, the draft stays on the device, and the page asks for a reload.
Tabs from before the handshake send no header, so after the first bump they get a generic "Not saved".

## Why reads are different

Expand-then-contract still applies to response shapes, because reads are never refused.
A tab that reads an answer it does not understand cannot be told to reload in the same way, so a field that the previous build reads must stay until the contract step.

The numbers that make up the handshake, and the contract step that is still pending, are in [Request conventions](../reference/request-conventions.md#version-handshake).
