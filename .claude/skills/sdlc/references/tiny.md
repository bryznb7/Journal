# Tiny path

For wording or a colour, with no change in behaviour.

1. **Show the change**: the exact diff, before writing anything. This is a gate: wait for the owner's yes.
2. **Apply** exactly the diff the owner approved.
3. **Verify**: follow [verify.md](verify.md).
4. **Commit**: a Conventional Commits message (`fix:` for anything visible in the app; `docs:` only when the change touches docs alone) whose body gives what changed, why, and the verify results.
5. **Pull request**: follow [pr.md](pr.md).

The tiny path has no review step: the owner already read the whole diff at step 1.
If applying the change reveals any behaviour change, stop and return to the size gate with `size:small` or `size:bug`.
