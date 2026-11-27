FROM mambaorg/micromamba:2.3.2-debian12-slim

USER root
SHELL ["/bin/bash", "-o", "pipefail", "-c"]

RUN micromamba install -y -n base -c conda-forge \
    nodejs=22 \
    python=3.11 \
    vina=1.2.7 \
    numpy \
    scipy \
    rdkit \
    meeko \
    gemmi \
    && micromamba clean --all --yes

ENV PATH="/opt/conda/bin:${PATH}"
ENV TNIK_PYTHON="/opt/conda/bin/python"
ENV TNIK_VINA="/opt/conda/bin/vina"
ENV TNIK_HOST="0.0.0.0"

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY . .

CMD ["npm", "start"]
