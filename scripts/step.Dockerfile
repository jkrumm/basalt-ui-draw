# syntax=docker/dockerfile:1
# The step image of `browsers` (project.yaml steps): Playwright's pinned image, which holds the headless shell and Chromium of
# the repo's playwright-core (tests/step-image.test.ts keeps the two versions the same), with make and the bun of
# packageManager on top. The image is built with no build context.
FROM mcr.microsoft.com/playwright:v1.66.0-noble@sha256:34fd38488e4367bb217f88795119f8f07eb2822ee8684d7f24d3430945319bbe
ARG BUN
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git make unzip \
 && rm -rf /var/lib/apt/lists/*
RUN case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=aarch64 ;; *) exit 1 ;; esac \
 && curl -fsSL -o /tmp/bun.zip "https://github.com/oven-sh/bun/releases/download/bun-v$BUN/bun-linux-$arch.zip" \
 && unzip -q /tmp/bun.zip -d /tmp && mv "/tmp/bun-linux-$arch/bun" /usr/local/bin/bun && ln -s bun /usr/local/bin/bunx \
 && rm -rf /tmp/bun.zip "/tmp/bun-linux-$arch"
# `render`, `check` and `mermaid` drive a browser found on the system (the tests skip where there is none): the image's Chromium.
# `render` searches /usr/bin/chromium first; the test gate (tests/cli/render.test.ts) searches /usr/bin/google-chrome.
RUN ln -s "$(ls -d /ms-playwright/chromium-*/chrome-linux*/chrome | head -n 1)" /usr/bin/chromium \
 && ln -s /usr/bin/chromium /usr/bin/google-chrome \
 && /usr/bin/chromium --version
