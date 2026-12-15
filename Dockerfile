# Production image for the existing Adventure Forge Express backend (server.ts).
# Cloud Run sets PORT=8080. The image builds the storefront into dist/ and runs
# the same server that local tests use. No secrets are baked into the image.
FROM node:22-slim

WORKDIR /app

COPY package.json bun.lock ./
# Install dev dependencies too: tsx runs server.ts and vite builds dist/.
RUN npm install --no-audit --no-fund

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

# tsx runs the TypeScript server directly; it is installed with the app dependencies.
CMD ["npx", "tsx", "server.ts"]
