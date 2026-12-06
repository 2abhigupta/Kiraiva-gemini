FROM node:24-alpine AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    PORT=8080 KIRAIVA_WEB_ROOT=/app/web \
    DATABASE_URL=sqlite:////app/data/kiraiva.db LLM_PROVIDER=auto TZ=Asia/Kolkata
WORKDIR /app
COPY backend/requirements.txt ./
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-noto-core \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir -r requirements.txt \
    && useradd --uid 10001 --create-home kiraiva \
    && install -d -o kiraiva -g kiraiva /app/data
COPY backend/app ./app
COPY --from=frontend /build/dist ./web
USER kiraiva
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s \
    CMD ["python", "-c", "import os; from urllib.request import urlopen; urlopen('http://127.0.0.1:' + os.environ['PORT'] + '/api/v1/health', timeout=2).close()"]
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port \"$PORT\""]
