# Cloud deployment

## Project owner preflight

Use an authorized, billed Google Cloud project. Record the project ID, Firebase web app configuration, existing/default Firestore database location, runtime region, private bucket, Artifact Registry repository, and confirmed Enterprise app and Standard or Plus licensing. Treat the Firebase web API key as public application configuration. Restrict its APIs and applicable web origins in Google Cloud. Never copy ADC files, private keys, or Secret Manager values into the workspace.

Enable only owner-approved services. The baseline uses `run.googleapis.com`, `cloudbuild.googleapis.com`, `artifactregistry.googleapis.com`, `firestore.googleapis.com`, `identitytoolkit.googleapis.com`, `securetoken.googleapis.com`, `aiplatform.googleapis.com`, `storage.googleapis.com`, and `logging.googleapis.com`. Secret Manager and Discovery Engine are needed only when using their respective features. Configure Email/Password and Anonymous providers in Firebase Authentication, authorize the deployed hostname for verification flows, and deploy `firestore.rules` and `firestore.indexes.json` using the Firebase CLI.

Use `asia-south1` for Cloud Run, the repository, Firestore and the private asset bucket when the project and regional APIs support it. Firestore location is selected at database creation. The model endpoint is separate. Use the documented Global Standard PayGo Gemini 3.5 Flash endpoint for synthetic testing, or set an owner-approved supported model and location. Confirm photo/audio and tool compatibility with a real call.

## Identities and build

- Give the Cloud Run identity Firestore application access via `roles/datastore.user`. Limit object permissions to the app asset bucket using `roles/storage.objectUser`. Give the identity model invocation permissions for direct Gemini audio and reasoning-engine query permissions when a deployed runtime is configured. The scope of a custom role should include the documented model prediction or runtime query permissions needed by the configured paths.
- Give Cloud Build a build identity scoped to upload to the app Artifact Registry repository, write logs, and access the build source bucket. The deployer needs Cloud Run deployment permissions and `iam.serviceAccounts.actAs` on the Cloud Run identity. The Enterprise admin role is for the operator who registers the agent.
- Grant Agent Runtime's workload identity permission to call the selected Gemini model. The runtime runs preparation tools and needs no Firestore, invoice bucket, or production app secrets.
- Avoid public bucket grants. Upload optional sandbox webhook credentials through Secret Manager. Grant `roles/secretmanager.secretAccessor` on that secret only and set `KIRAIVA_SANDBOX_SECRET_VERSION` to the Secret Manager resource accepted by Cloud Run.
- Configure project-scoped budget alerts against the available credit and route Cloud Logging signals for 5xx errors, throttling, runtime latency, and Gemini fallback mode. Review usage during judging. Budget alerts are notifications.

## Agent Runtime and registration

Use Python with the project dependencies and ADC. Export `GOOGLE_CLOUD_PROJECT` and `KIRAIVA_AGENT_STAGING_BUCKET` with a `gs://` prefix. Run `python scripts/agent_runtime.py deploy` to deploy the orchestrator. Record the generated `projects/.../locations/.../reasoningEngines/...` resource. Set it as `KIRAIVA_AGENT_RESOURCE` for the Cloud Run deployment. Use the evaluation runner after deployment to exercise the actual remote ADK instance. The raw microphone recording is converted to a bounded audio sample and transcribed via Gemini. Its editable transcript goes through the same deployed ADK proposal handler as typed input.

In the existing Gemini Enterprise app, open **Agents → Add an agent → Custom agent via Agent Runtime**. Add the full resource name, name it **Kiraiva Orchestrator**, and share it with the authorized audience. The Enterprise agent previews voice-transcript actions. Kiraiva’s authenticated app supplies store records for private reads and records explicit approvals. Test both entry points. Record the Enterprise app ID and the registered agent ID along with the Runtime resource name. If the project lacks a license, permissions, or supported location, record the actual console/API error instead of claiming registration.

- [Deploy a Google ADK agent](https://docs.cloud.google.com/gemini-enterprise-agent-platform/build/runtime/quickstart-adk)
- [Register and manage an ADK agent in Gemini Enterprise](https://docs.cloud.google.com/gemini/enterprise/docs/register-and-manage-an-adk-agent)
- [Agent Runtime locations](https://docs.cloud.google.com/gemini-enterprise-agent-platform/resources/agent-locations)
- [Flash model and endpoint documentation](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/3-5-flash)

## Cloud Run

From Bash or Google Cloud Shell, export the authorized project, `FIREBASE_WEB_API_KEY`, `KIRAIVA_STORAGE_BUCKET` (bucket name without `gs://`), `KIRAIVA_RUN_SERVICE_ACCOUNT`, and optionally `KIRAIVA_AGENT_RESOURCE`. Configure the optional environment overrides in `.env.example` as needed.

```sh
bash scripts/deploy.sh --check
bash scripts/deploy.sh --deploy
```

The first command reads project configuration. The second submits Cloud Build, deploys the image with same-origin API access, and runs the HTTP smoke test. Cloud Run serves the public shell while Firebase validates business API access. If organization policy requires IAM invocation, the project owner must configure the authorized path for judges.

Verify the URL on a phone or browser over HTTPS. Open two demo sessions and confirm that each writes to its own store. Complete the walkthrough, download the invoice, and check the audit events. Revisit after a new Cloud Run revision to confirm durable records. Check the agent mode on the reviewed actions and inspect the Runtime logs for successful invocation.

Use `bash scripts/cleanup.sh --delete-run-service` to remove the specified Cloud Run service after review. Use `python scripts/agent_runtime.py delete --resource FULL_RESOURCE_NAME` for a dedicated runtime. Review and clean up only project-owned test resources such as dedicated images and staging objects. Keep shared resources and business data unless their deletion is separately authorized.
