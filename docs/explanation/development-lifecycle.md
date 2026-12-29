# How a change travels

Nowment has one owner and is built mostly by agents.
An agent can write a change quickly, so the slow and careful part is deciding what to build, checking it, and choosing when it reaches people.
The lifecycle puts the owner at those points and leaves the rest to run.

For what each path does step by step, read [Lifecycle paths](../reference/lifecycle-paths.md); for the scripts and labels, [Lifecycle scripts and labels](../reference/lifecycle-scripts-and-labels.md).

## One door for every change

Every change starts with `/sdlc`, and only the owner can start it ([ADR 0082](../adr/0082-changes-go-through-sdlc.md)).
The first thing it settles is size, because a wording change and a new feature do not deserve the same ceremony.
A small change gets a short interview and a plan; a large one gets requirements, a design, a spec and tickets, each a chance to notice a mistake while it is still cheap.

## Where the owner decides

A gate is a stop where the run waits for the owner.
The gates sit where a wrong turn costs the most: the size, the plan or spec, every merge and every deploy.
Building, testing and opening a pull request need no gate, because each can be undone.

A large change has many merges, and waiting for the owner at each one can take longer than the work.
So the owner can answer those gates once, together with the ticket breakdown, and the tickets are then built and merged while the owner is away ([ADR 0101](../adr/0101-one-mandate-lets-a-large-change-run-unattended.md)).
That is safe to give ahead because a merge reaches no one: the release and the deploy, which do, still wait for the owner.

## Why the state is in GitHub

A session can end at any moment, and the next one starts with no memory of it.
So the stage of a change is a label on its issue and its decisions are comments there, and any later session can go on from them.
