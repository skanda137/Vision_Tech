# One image: the web page is built with Node, then served by the Python API.
# Run as ONE process (no --workers): live classes are held in that process's memory.

FROM node:22-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY backend/app backend/app
COPY --from=web /app/web/dist web/dist
WORKDIR /app/backend
RUN useradd --create-home app
USER app
# Render sets PORT (default 10000) and terminates HTTPS in front of the app.
ENV TRUST_PROXY=1
CMD ["sh", "-c", "exec uvicorn app.main:app --no-access-log --host 0.0.0.0 --port ${PORT:-10000}"]
