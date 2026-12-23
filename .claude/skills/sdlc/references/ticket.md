# Ticket

Builds one ticket of a large change ([large.md](large.md)) in one session, from its branch to its pull request.
Reached by `/sdlc #<ticket>`, or by an Orca worker whose coordinator briefed it with the ticket number and this file.

1. **Preflight**: a worker that was briefed with this file follows [preflight.md](preflight.md) first.
2. **Read**: `gh issue view <ticket> --json number,title,body,labels`, and state its title. Its Parent section names the parent; read the parent with `gh issue view <parent> --json body,comments`. Save the ticket, the parent's body (the spec) and the parent's design comment to one file outside the repository (`mktemp`), whose path the review uses as the spec.
3. **Branch**: unless the current branch is already `bryznb7/<ticket>-<slug>`, run `git fetch origin` and `git switch -c bryznb7/<ticket>-<slug> origin/main`.
4. **Build**: a `size:bug` ticket follows [bug.md](bug.md) steps 1 to 3. Any other ticket follows `mattpocock-skills:implement` up to its review: build with `mattpocock-skills:tdd` at the seams the design comment chose. The steps below replace that skill's own review and commit, in this order. A ticket that creates, turns on or removes a flag does so as `CODING_STANDARDS.md` standard 10 says. A bug found along the way goes through `mattpocock-skills:diagnosing-bugs`.
5. **Verify**: follow [verify.md](verify.md).
6. **Commit** each verified slice: a Conventional Commits message whose body gives what changed, why, and the verify results.
7. **Review**: follow [review.md](review.md), with the saved file as the spec. Commit each review fix the same way, after verify passes again.
8. **Pull request**: follow [pr.md](pr.md); its body carries `Refs #<ticket>` on a line of its own. A worker then hands the pull request back to its coordinator.

A ticket that grows past one session stops: say what is left, and tell the coordinator, or the owner when there is none.
