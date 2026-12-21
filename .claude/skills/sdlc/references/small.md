# Small path

For a change in how one feature behaves that fits one session.

1. **Interview**: invoke `mattpocock-skills:grilling` about the change. It is done when the change's behaviour is unambiguous: what a person does, what they see, and what happens at each edge the owner cares about. If the answers show more than one session of work, return to the size gate with `size:large`.
2. **Plan**: write the plan of the change: the behaviour, the files it touches, the tests that prove it, and the docs it makes untrue. This is a gate: wait for the owner's yes. Then save the approved plan as the change's spec: as a comment on the issue (`gh issue comment <n> --body-file -`) when there is one, and always as a file outside the repository (`mktemp`), whose path the review uses.
3. **Build**: invoke `mattpocock-skills:tdd` and build the plan one red-green slice at a time.
4. **Verify**: follow [verify.md](verify.md).
5. **Commit** each verified slice: a Conventional Commits message whose body gives what changed, why, and the verify results. A change that breaks the public API carries `!` (`CODING_STANDARDS.md` standard 4).
6. **Review**: follow [review.md](review.md), with the saved plan as the spec. Commit each review fix the same way, after verify passes again.
7. **Pull request**: follow [pr.md](pr.md).
