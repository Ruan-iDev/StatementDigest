# Hosted Flow phone site. The database URL is supplied at run time, never baked in.
FROM node:20-bookworm-slim AS ui
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend ./
ENV LEDGERFLOW_DESKTOP=1
ENV NEXT_PUBLIC_API_URL=/api
ENV NEXT_PUBLIC_FLOW_HOSTED=1
ENV NEXT_PUBLIC_APP_VERSION=2.1.13
RUN npm run build

FROM python:3.12-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    && rm -rf /var/lib/apt/lists/*
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/app ./app
COPY backend/run.py ./run.py
COPY --from=ui /src/out /ui
RUN mkdir -p /data
ENV LEDGERFLOW_HOSTED=1
ENV LEDGERFLOW_UI_DIR=/ui
ENV LEDGERFLOW_DATA=/data
ENV LEDGERFLOW_DEBUG=false
ENV LEDGERFLOW_APP_VERSION=2.1.13
ENV PORT=8080
EXPOSE 8080
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080}"]
