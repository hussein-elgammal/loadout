# Contributing

Bug reports and pull requests are welcome.

```bash
npm install
npm test        # builds, then runs all tests
npm start       # run the app
```

- Run the app against a fake home while developing: `LOADOUT_HOME=/path/to/fake/home npm start`. Never put real config, session logs or keys in tests or fixtures.
- Anything that writes to a user's config needs a test that runs on a fixture folder.
- The app must stay read-only until the user confirms a change, and must never show MCP server secrets (env values, arguments, headers).

## Reporting a security problem

Please do not open a public issue. Use GitHub's "Report a vulnerability" on the Security tab of this repository.
