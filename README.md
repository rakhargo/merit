# Merit

Pay-per-review agent for hackathon submissions.

Hackathon organizers have to open repositories, pull requests, and CI runs for each submission. Merit checks those sources against a rubric and returns an evidence-linked report with actions the builder can take.

## Example challenge

The `api-integration-challenge-v1` rubric covers an independent hackathon where teams submit a working API integration. A [sample submission](examples/api-integration-submission.md) supplies a project summary, public repository, implementation pull request, integration test run, and demo link.

Merit checks that the PR and CI run belong to the project. It compares the CI run's revision with the PR head and checks whether the required `integration-tests` job passed. The report records which evidence GitHub confirms and which fields the builder supplied. The organizer reviews the demo and makes the final decision.

## Review API

`POST /review` accepts a JSON body like this:

```json
{
  "issueUrl": "https://github.com/your-account/merit/issues/1",
  "program": "api-integration-challenge-v1"
}
```

Use a public GitHub issue with the sample submission headings. An x402 client sends the request, receives a `402 Payment Required` challenge, and retries with payment authorization. One completed review costs **0.01 USDC** on Stellar. `GET /health` is free.

A completed review returns a `verdict` (`review_ready`, `changes_required`, or `manual_review_required`), individual `checks` with status, evidence type and source, and `reviewNotes`. An incomplete submission still receives an actionable review. Invalid requests, unavailable submission issues, and temporary GitHub service errors return `4xx` or `5xx` and do not settle payment.

## Run locally

Use Node.js 22 or later.

```sh
npm ci
npm test
```

Set `environments.testnet.pinned.payTo` and `environments.mainnet.pinned.payTo` in [wasit.config.json](wasit.config.json). Set `endpoints[0].body.issueUrl` to the public example issue. The testnet seller uses the public facilitator by default. Follow the [starter setup guide](https://github.com/wasit-labs/wasit-starter#before-you-start) to fund testnet accounts, set USDC trustlines, and obtain facilitator keys.

```sh
npm start
```

The default testnet seller listens on `127.0.0.1:4413`. From a second shell, this request displays the payment challenge:

```sh
curl -i http://127.0.0.1:4413/review \
  -H 'Content-Type: application/json' \
  -d '{"issueUrl":"https://github.com/your-account/merit/issues/1","program":"api-integration-challenge-v1"}'
```

## Verify the payment flow with WASIT

WASIT checks the x402 payment behavior in the terminal and GitHub Actions. Use the [official testnet guide](https://github.com/wasit-labs/wasit-starter#step-4-the-paid-checks-on-testnet-11-passes) for the test-only payer key and testnet facilitator setup. Stop an existing testnet server before using `--start`.

```sh
npx -y @wasit-dev/cli@0.8.0 run --read-only --start
npx -y @wasit-dev/cli@0.8.0 run --start
```

For [mainnet read-only checks](https://github.com/wasit-labs/wasit-starter#step-6-the-free-checks-on-mainnet-no-payment), set the mainnet facilitator key as `OZ_API_KEY` in the seller shell. Start the seller with `X402_NETWORK=stellar:pubnet npm start`, then run the checks from a second shell:

```sh
npx -y @wasit-dev/cli@0.8.0 run --read-only --env mainnet
```

[The WASIT workflow](.github/workflows/wasit.yml) runs free testnet checks on pull requests. Set repository secrets `WASIT_TESTNET_PAYER` and `OZ_MAINNET_API_KEY` for the testnet payment and mainnet read-only jobs on `main`. Keep keys and run logs outside the repository.

Built from the [WASIT x402 starter](https://github.com/wasit-labs/wasit-starter).
