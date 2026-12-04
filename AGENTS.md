# Working on Appamāda

Read README.md, the shared blueprint linked there, claude-progress.md and feature_list.json. Inspect git status and recent commits. Run ./init.sh to establish the platform baseline. Record any missing toolchain or failing check.

Work on one unfinished feature at a time. Follow the book API and revision contract. Verify each listed acceptance step through the normal client or worker entry point. Set passes to true only with reproducible evidence.

Before handoff, run affected checks, review the diff and append the feature ID, commands, results, remaining blockers and next action to claude-progress.md.

Push verified changes directly to main. Open a pull request only when the owner explicitly requests one. Keep the build and CI current with each implementation change. Watch the main-branch run and fix failures. When the first buildable target lands, add its build and tests to ./init.sh and CI in the same commit.
