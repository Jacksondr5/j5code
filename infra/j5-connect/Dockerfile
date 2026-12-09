FROM caddy:2.11.2-alpine@sha256:834468128c7696cec0ceea6172f7d692daf645ae51983ca76e39da54a97c570d AS caddy
FROM ghcr.io/dexidp/dex:v2.46.1@sha256:65b72ca0f4b0bf6d4ada84ec21da8851782563404ac7b8f926923d27ceced9ab

USER root
RUN apk add --no-cache python3 \
    && case "$(uname -m)" in \
        x86_64) grpcurl_arch=x86_64; grpcurl_sha=a926b62a85787ccf73ef8736b3ae554f1242e39d92bb8767a79d6dd23b11d1d5 ;; \
        aarch64) grpcurl_arch=arm64; grpcurl_sha=b20a00c1cb82ab81ec32696766d4076e99b4cb5ca0823a71767ba64dbea0f263 ;; \
        *) echo "Unsupported grpcurl architecture" >&2; exit 1 ;; \
    esac \
    && wget -qO /tmp/grpcurl.tar.gz "https://github.com/fullstorydev/grpcurl/releases/download/v1.9.3/grpcurl_1.9.3_linux_${grpcurl_arch}.tar.gz" \
    && echo "$grpcurl_sha  /tmp/grpcurl.tar.gz" | sha256sum -c - \
    && tar -xzf /tmp/grpcurl.tar.gz -C /usr/local/bin grpcurl \
    && rm /tmp/grpcurl.tar.gz \
    && wget -qO /opt/dex-api.proto https://raw.githubusercontent.com/dexidp/dex/v2.46.1/api/v2/api.proto \
    && echo "24b7ae0368b57ba082b13c6b40521bbed9bae058bbe150c1b0163b0018c90b67  /opt/dex-api.proto" | sha256sum -c - \
    && mkdir -p /data/caddy /config/caddy \
    && chown -R dex:dex /data /config
COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
WORKDIR /opt/j5-connect
COPY Caddyfile dex.json connect.py register.py ./
COPY --chmod=755 clients.py ./
RUN mv /opt/dex-api.proto . && ln -s /opt/j5-connect/clients.py /usr/local/bin/j5-connect
COPY connectors/ ./connectors/
# Dex's own pages, with J5 Connect's theme added.
RUN cp -R /srv/dex/web ./web
COPY web/ ./web/

ENV XDG_DATA_HOME=/data XDG_CONFIG_HOME=/config \
    DEX_SESSIONS_ENABLED=false DEX_EXPAND_ENV=false \
    DEX_CONTINUE_ON_CONNECTOR_FAILURE=false DEX_CONFIG_DISALLOW_UNKNOWN_FIELDS=true
USER dex:dex
ENTRYPOINT ["python3", "/opt/j5-connect/connect.py"]
