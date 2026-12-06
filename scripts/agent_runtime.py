"""Deploy the same ADK definition used by Kiraiva's FastAPI app."""

import argparse
import os
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("operation", choices=["show", "deploy", "delete"])
    parser.add_argument("--resource")
    args = parser.parse_args()

    import vertexai
    from vertexai import agent_engines, types
    from app.agent import create_agent

    project = os.environ["GOOGLE_CLOUD_PROJECT"]
    region = os.getenv("KIRAIVA_RUNTIME_REGION", "asia-south1")
    client = vertexai.Client(project=project, location=region)
    if args.operation == "show":
        for resource in client.agent_engines.list():
            print(resource.api_resource.name)
    elif args.operation == "delete":
        if not args.resource or not args.resource.startswith(f"projects/{project}/locations/{region}/reasoningEngines/"):
            parser.error("Supply the full Agent Runtime resource in the selected project and region")
        client.agent_engines.delete(name=args.resource)
    else:
        model_location = os.getenv("KIRAIVA_MODEL_LOCATION", "global")
        resource = client.agent_engines.create(
            agent=agent_engines.AdkApp(agent=create_agent()),
            config={
                "display_name": "Kiraiva Orchestrator",
                "description": "Voice-first demand, promise, restock, billing and analytics proposals",
                "requirements": ["google-cloud-aiplatform[agent_engines,adk]==2.11.0",
                                 "google-adk==2.16.0", "google-genai==3.7.0"],
                "extra_packages": [str(Path(__file__).resolve().parents[1] / "backend" / "app")],
                "staging_bucket": os.environ["KIRAIVA_AGENT_STAGING_BUCKET"],
                "identity_type": types.IdentityType.AGENT_IDENTITY,
                "min_instances": 0,
                "max_instances": 2,
                "env_vars": {"GEMINI_MODEL": os.getenv("GEMINI_MODEL", "gemini-3.5-flash"),
                             "GOOGLE_CLOUD_LOCATION": model_location, "GOOGLE_GENAI_USE_VERTEXAI": "true"},
            },
        )
        print(resource.api_resource.name)


if __name__ == "__main__":
    main()
