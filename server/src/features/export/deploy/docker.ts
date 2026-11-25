import { RUNNER_CHAT_SETTINGS } from '../../workflows/index.ts';

const DIGEST = /^[^\s@]+@sha256:[0-9a-f]{64}$/;

export type DeployFiles = { kind: 'files'; files: Map<string, string> } | { kind: 'none'; note: string };

export const imageProblem = (image: string): string | null => (image && !DIGEST.test(image) ? 'The Node image must be named with its digest, like node@sha256:<64 hex characters>; a tag can change under you (ACC_DELIVERY_NODE_IMAGE).' : null);

const upgrade = `# Upgrading this deployment

Unpack the new release beside the live one, then run the upgrade from the new folder:

\`\`\`
node <new folder>/runner/standalone/main.ts upgrade --live <live folder> --state <state folder>
\`\`\`

It copies the live \`.env\`, runs \`verify\` (RUNNER_TRUSTED_KEYS and RUNNER_DEPLOYMENT must be set) and the retrieval cases, which need no network. If either fails, nothing is switched. When both pass and no runner holds the state folder, it backs the state folder up to \`<state folder>.backup\`, keeps the live release as \`<live folder>.previous\` and puts the new release in its place.

Then start the runner (with Docker: \`docker compose up -d --build\` in \`deploy/\`) and watch \`GET /readyz\` until it answers 200. It lists the release, bundle id and hashes now running.

To go back, stop the runner and run:

\`\`\`
node <live folder>/runner/standalone/main.ts rollback --live <live folder> --state <state folder>
\`\`\`

It puts the previous release back and restores the state backup, so the runner starts on the older release without \`--allow-downgrade\`.
`;

export function deployFiles(image: string): DeployFiles {
  if (!image) return { kind: 'none', note: 'No Docker files were written: no Node image is set. Name one with its digest to get them (ACC_DELIVERY_NODE_IMAGE).' };
  const bad = imageProblem(image);
  if (bad) throw new Error(bad);
  const S = RUNNER_CHAT_SETTINGS;
  const dockerfile = `FROM ${image}
WORKDIR /app
COPY --chown=node:node . /app
ENV NODE_ENV=production
USER node
HEALTHCHECK --interval=30s --timeout=10s --retries=3 CMD ["node", "runner/standalone/main.ts", "health"]
CMD ["node", "runner/standalone/main.ts", "serve"]
`;
  const compose = `services:
  chatbot:
    build:
      context: ..
      dockerfile: deploy/Dockerfile
    init: true
    read_only: true
    user: node
    mem_limit: 512m
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    env_file: ../.env
    environment:
      NODE_ENV: production
      RUNNER_HOST: 0.0.0.0
      RUNNER_PORT: "4590"
      RUNNER_STATE_DIR: /state
      RUNNER_ADMIN_HOST: ${S.RUNNER_ADMIN_HOST.fallback}
    ports:
      - "127.0.0.1:4590:4590"
    volumes:
      - state:/state
    tmpfs:
      - /tmp
volumes:
  state: {}
`;
  return { kind: 'files', files: new Map([['deploy/Dockerfile', dockerfile], ['deploy/compose.yaml', compose], ['deploy/UPGRADE.md', upgrade]]) };
}
