FROM python:3.14-slim

RUN apt-get update && apt-get install -y ffmpeg gcc && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
    && pip install --no-cache-dir debugpy

COPY . .

EXPOSE 8080

CMD ["python", "-u", "server.py"]
