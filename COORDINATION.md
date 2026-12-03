# Appamāda parallel implementation and handoffs

Use this protocol when assigning implementation agents. Each workstream starts immediately on the work it can validate with available inputs. A pending dependency parks only the step that needs it.

## Start together

| Workstream | First runnable work | Publishes for other agents |
| --- | --- | --- |
| Source inventory | Map public sections, collect representative source metadata and record exceptions | Coverage report, approved examples and original-host capability findings |
| Catalog and Firebase | Draft the shared contract, publish synthetic fixtures, set up emulator validation and the publisher skeleton | Pinned contract and fixtures, staging manifest, production release ID |
| Web interface | Create the bilingual shell, routes, local library and fixture-backed reader and players | Browser results and original-host CORS findings |
| iOS | Set up unsigned CI, adaptive SwiftUI shell, local storage and fixture-backed PDFKit and playback | Simulator results and signed beta evidence when available |
| Android | Set up unsigned CI, adaptive shell, reader compatibility checks and fixture-backed Media3 playback | Emulator, reader and foldable compatibility evidence |

Assign a named owner to each workstream when launching agents. Use independent branches and PRs. The web repo houses two or more workstreams, so agree on ownership of shared schema, Firebase and CI files before editing them. Put proposed changes to those files in the owning workstream's PR and link it from consumer PRs.

## Record and revisit dependencies

1. Put each cross-repo dependency in a linked GitHub issue or PR. The consumer records the upstream owner or workstream, exact artifact needed, acceptance check that depends on it, interim fixture or interface, and the work it is moving to. The provider links the consumer issues from its own work item. Keep a small **Pending integration** list in each active PR description.
2. Continue the next independent step. Use the latest pinned shared fixture, or a clearly marked synthetic fixture while the contract is in draft. Keep temporary adapters behind a local-development boundary and document any assumption that could affect a consumer. Fixture checks can pass while the real integration check stays pending.
3. When the artifact is ready, the provider updates the shared work item and mentions the assigned consumer owners there. Include the immutable commit, release ID or staging manifest, compatibility notes and verification evidence. Use the same work item for any corrections to the handoff.
4. Consumers check linked dependencies at the start of work, before switching tasks and before opening or merging a PR. When a provider is ready, return at the next safe checkpoint. Pin the published input, rerun the pending acceptance check, update the downstream PR with the result, and remove superseded fixtures or adapters where appropriate. If it fails, attach reproduction evidence and resume independent work while the relevant owner fixes it.
5. If a workstream exhausts its runnable tasks, hand off its verified changes and report the exact dependency and who owns it. Continue with available work in another assigned area, or leave the next action in the tracker so another agent can resume. Keep production promotion gated on real source, credentials and device evidence where required.

## First integration handoffs

| Provider handoff | Consumer can do meanwhile | Consumer returns to |
| --- | --- | --- |
| Source inventory and host checks | Catalog and client agents use representative synthetic pages and media | Reconcile public coverage and run the same journeys with approved original URLs |
| Contract and fixture release | Client agents implement navigation, local storage, reader, playback and downloads behind provisional interfaces | Pin the shared fixtures and verify decoding, identities, order and compatibility |
| Hosted staging catalog | Client agents use bundled fixtures or a test server | Point staging builds at the real manifest and exercise refresh, failure and fallback |
| Store credentials or device access | Mobile agents build unsigned and run hosted automated checks | Produce signed beta builds and verify the pending device-only acceptance checks |

For example, Android can finish Media3 offline playback against a local fixture while the catalog team prepares the staging manifest. The Android PR keeps staging asset resolution pending. Once the provider posts the manifest ID, Android pins it, runs the original-URL download and cold offline seek checks, and records the results in the same PR.
