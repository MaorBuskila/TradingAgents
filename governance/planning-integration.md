# Integration

The integration owner controls integration/v24. At this checkpoint draft 10 is f0bfed99fc9f884a6b25adf9143a1e478121a69c. Recheck the actual bases and submodule pin. Do not merge unrelated UI, PRS or Smart Money work.

1. Run the legacy dependency check on the proposed diff using python3 governance/check_v24.py BASE HEAD. Review findings against migration.md. The check flags candidates for human review.
2. Run integration/p027/run.sh with the matching Worker checkout, locked dependencies and original submodule. Verify outputs and price basis. Review patches separately from runtime wiring.
3. Apply planning-validation.md to the actual build. Document unavailable checks. Preserve an explicit rollback SHA and keep the production site unchanged.
4. Require separate review of evidence, provider cost, data compatibility and rollout before any promotion.
