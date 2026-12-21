# Small path

For a change in how one feature behaves that fits one session.

1. **Interview**: invoke `mattpocock-skills:grilling` about the change. It is done when the change's behaviour is unambiguous: what a person does, what they see, and what happens at each edge the owner cares about. If the answers show more than one session of work, return to the size gate with `size:large`.
2. **Plan**: write the plan of the change in the conversation: the behaviour, the files it touches, the tests that prove it, and the docs it makes untrue. This is a gate: wait for the owner's yes.
3. **Build**: invoke `mattpocock-skills:tdd` and build the plan one red-green slice at a time.
4. **Verify**: follow [verify.md](verify.md).
5. **Review**: follow [review.md](review.md).
6. **Commit** each verified slice and each review fix: a Conventional Commits message whose body gives what changed, why, and the verify results. A change that breaks the public API carries `!` (`CODING_STANDARDS.md` standard 4).
7. **Pull request**: follow [pr.md](pr.md).
