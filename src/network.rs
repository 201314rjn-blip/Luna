use axum::{
    Router,
    extract::{ConnectInfo, Request, State},
    http::{StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
};
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4};
use tokio::net::TcpListener;

#[derive(Clone, Copy)]
struct Endpoint {
    addr: SocketAddrV4,
    mask: u32,
}
impl Endpoint {
    fn wifi(cidr: &str) -> Option<Self> {
        let (ip, bits) = cidr.split_once('/')?;
        let ip = ip.parse::<Ipv4Addr>().ok()?;
        let bits = bits.parse::<u32>().ok()?;
        if !ip.is_private() || !(8..=30).contains(&bits) {
            return None;
        }
        // Never extend the allowed range beyond the adapter's own /24.
        Some(Self {
            addr: SocketAddrV4::new(ip, 3780),
            mask: u32::MAX << (32 - bits.max(24)),
        })
    }
    fn accepts(self, peer: SocketAddr, req: &Request) -> bool {
        let SocketAddr::V4(peer) = peer else {
            return false;
        };
        let host = self.addr.to_string();
        let h = req.headers();
        (u32::from(*peer.ip()) & self.mask) == (u32::from(*self.addr.ip()) & self.mask)
            && h.get(header::HOST).is_some_and(|v| v == host.as_str())
            && (self.addr.ip().is_loopback() || req.uri().path() != "/api/busy")
    }
    fn check_source(self, req: &Request) -> Result<(), &'static str> {
        if req.method() != "POST" {
            return Ok(());
        }
        let headers = req.headers();
        let expected = format!("http://{}", self.addr);
        if headers.get_all(header::ORIGIN).iter().count() > 1
            || headers
                .get("sec-fetch-site")
                .is_some_and(|site| site != "same-origin" && site != "none")
        {
            return Err("来源校验失败（S1），请直接在浏览器中打开 Luna。");
        }
        let origin = headers.get(header::ORIGIN);
        if let Some(value) = origin
            && value != "null"
        {
            return if value == expected.as_str() {
                Ok(())
            } else {
                Err("来源地址不匹配（S2），请用同一 IP 和端口打开登录页。")
            };
        }
        // A custom API header requires a browser preflight across origins.
        // Luna does not grant CORS access. Never override an explicit foreign origin.
        let marked = req.uri().path().starts_with("/api/")
            && headers
                .get("x-luna-request")
                .is_some_and(|v| v == "workspace");
        let referer = headers.get(header::REFERER);
        if let Some(value) = referer
            && !value
                .as_bytes()
                .starts_with(format!("{expected}/").as_bytes())
        {
            return Err("页面来源不匹配（S3），请直接在浏览器中打开 Luna。");
        }
        if marked || (origin.is_none() && referer.is_some()) {
            return Ok(());
        }
        Err("缺少登录来源信息（S4），请刷新页面后重试。")
    }
}
async fn guard(
    State(endpoint): State<Endpoint>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    req: Request,
    next: Next,
) -> Response {
    if !endpoint.accepts(peer, &req) {
        return (
            StatusCode::FORBIDDEN,
            "访问地址或网段不匹配（N1），请检查 Wi-Fi 和访问地址。",
        )
            .into_response();
    }
    if let Err(message) = endpoint.check_source(&req) {
        return (StatusCode::FORBIDDEN, message).into_response();
    }
    let mut r = next.run(req).await;
    r.headers_mut()
        .entry(header::X_FRAME_OPTIONS)
        .or_insert("DENY".parse().unwrap());
    r.headers_mut()
        .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    r
}
async fn serve(listener: TcpListener, endpoint: Endpoint, app: Router) -> std::io::Result<()> {
    println!("http://{}", endpoint.addr);
    axum::serve(
        listener,
        app.layer(middleware::from_fn_with_state(endpoint, guard))
            .into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await
}
pub async fn start(local: TcpListener, app: Router, admin_ready: bool) -> std::io::Result<()> {
    let local_addr = super::HOST.parse().unwrap();
    if admin_ready
        && !cfg!(test)
        && let Ok(value) = std::env::var("LUNA_WIFI")
    {
        if let Some(endpoint) = Endpoint::wifi(&value) {
            match TcpListener::bind(endpoint.addr).await {
                Ok(listener) => {
                    let lan = app.clone();
                    tokio::spawn(async move {
                        if let Err(e) = serve(listener, endpoint, lan).await {
                            eprintln!("Wi-Fi: {e}")
                        }
                    });
                }
                Err(e) => eprintln!("Wi-Fi listener unavailable: {e}"),
            }
        } else {
            eprintln!("Invalid Wi-Fi subnet, using localhost only")
        }
    }
    serve(
        local,
        Endpoint {
            addr: local_addr,
            mask: u32::MAX,
        },
        app,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wifi_boundary() {
        let endpoint = Endpoint::wifi("192.168.50.10/24").unwrap();
        let check = |ip: &str, host: &str, origin: &str, path: &str| {
            let req = Request::builder()
                .uri(path)
                .method("POST")
                .header("Host", host)
                .header("Origin", origin)
                .body(axum::body::Body::empty())
                .unwrap();
            endpoint.accepts(ip.parse().unwrap(), &req) && endpoint.check_source(&req).is_ok()
        };
        let host = "192.168.50.10:3780";
        let origin = "http://192.168.50.10:3780";
        let peer = "192.168.50.20:50000";
        assert!(check(peer, host, origin, "/api/session"));
        assert!(!check("192.168.51.20:50000", host, origin, "/api/session"));
        assert!(!check(peer, host, "http://example.com", "/api/session"));
        assert!(!check(peer, "127.0.0.1:3780", origin, "/api/session"));
        assert!(!check(peer, host, origin, "/api/busy"));
        assert!(Endpoint::wifi("0.0.0.0/0").is_none());
        assert!(Endpoint::wifi("8.8.8.8/24").is_none());
    }
    #[test]
    fn browser_source_fallback() {
        let endpoint = Endpoint::wifi("192.168.50.10/24").unwrap();
        let allowed =
            |origin: Option<&str>, referer: Option<&str>, marked: bool, site: &str, path: &str| {
                let mut builder = Request::builder()
                    .uri(path)
                    .method("POST")
                    .header("sec-fetch-site", site);
                if let Some(v) = origin {
                    builder = builder.header(header::ORIGIN, v)
                }
                if let Some(v) = referer {
                    builder = builder.header(header::REFERER, v)
                }
                if marked {
                    builder = builder.header("x-luna-request", "workspace")
                }
                endpoint
                    .check_source(&builder.body(axum::body::Body::empty()).unwrap())
                    .is_ok()
            };
        let login = Some("http://192.168.50.10:3780/login");
        let api = "/api/session";
        assert!(allowed(None, login, false, "same-origin", "/login"));
        assert!(allowed(None, None, true, "same-origin", api));
        assert!(allowed(Some("null"), None, true, "same-origin", api));
        assert!(!allowed(None, None, false, "same-origin", api));
        assert!(!allowed(
            Some("null"),
            login,
            false,
            "same-origin",
            "/login"
        ));
        assert!(!allowed(None, None, true, "cross-site", api));
        assert!(!allowed(
            Some("http://other.example"),
            login,
            true,
            "same-origin",
            api
        ));
        assert!(!allowed(
            None,
            Some("http://192.168.50.10:3780@other.example/login"),
            true,
            "same-origin",
            api
        ));
    }
}
