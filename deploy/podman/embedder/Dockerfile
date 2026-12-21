FROM python:3.12-slim
WORKDIR /srv
RUN pip install --no-cache-dir --retries 10 --timeout 120 fastapi uvicorn
# Separate layer: sentence-transformers pulls a large torch wheel; a broken
# pipe mid-download must not force a rebuild of the small deps above.
RUN pip install --no-cache-dir --retries 10 --timeout 120 sentence-transformers
COPY app.py /srv/app.py
# Bake the model into the image so first container start needs no download.
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('BAAI/bge-small-en-v1.5')"
EXPOSE 8000
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
