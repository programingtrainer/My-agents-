# Development Roadmap

## Done
1. Android and backend foundations.
2. Authentication, sessions and account security.
3. Provider interface, per-user key encryption and routing.
4. Agent registry, permissions and approval flow.
5. End-to-end task workflow with memory, learning and recovery.
6. CI/CD for typecheck, tests, APK and Worker deployment.

## Next
1. Split the Android UI into per-screen files with ViewModels and add UI tests.
2. Commit `package-lock.json` and use `npm ci` in CI.
3. Edge rate limiting and a security review before public launch.
4. Release signing and a tagged release pipeline for the APK.
5. Additional integrations, validated one at a time.

Do not enable all integrations or agents at once. Validate each capability in isolation before expanding access.
