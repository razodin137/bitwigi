# Agent instructions

This repository follows the razodin137 house style, and the gate is executable:

    house fix      # apply every lane's fixer
    house check    # read-only gate; exit 0 means clean

Rules:

1. Run `house fix`, then `house check`, until `house check` exits 0. Run `house check` before you call the work done.
2. Exit 1 means violations remain; keep fixing. Exit 2 means a lane has files but no tool or config: report which one and do not route around it.
3. Fix the source. Never disable a rule, edit the shared `@razodin137/*` configs, or edit `node_modules`.
4. Do not commit unless asked.

If `house` is unavailable on this machine, install the packages by path from the fork; the checkout's AGENTS.md has the commands.
