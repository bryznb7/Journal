# Bug path

For something that is broken.

1. **Go red**: invoke `mattpocock-skills:diagnosing-bugs` and follow it until one command goes red on this bug and only this bug.
2. **Pin it**: that command becomes the regression test, in the suite the area already uses. Run it and watch it fail.
3. **Fix the root cause** the diagnosis found, then watch the regression test pass. Invoke `mattpocock-skills:tdd` for any further slice the fix needs.
4. **Verify**: follow [verify.md](verify.md).
5. **Review**: follow [review.md](review.md).
6. **Commit**: a `fix:` Conventional Commits message whose body gives the cause, the fix, the regression test, and the verify results.
7. **Pull request**: follow [pr.md](pr.md).
