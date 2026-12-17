use reqwest::{Client, RequestBuilder};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::Duration;

#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(tag = "kind", content = "query", rename_all = "lowercase")]
pub enum Lookup {
    Weather(String),
    Wiki(String),
    Web(String),
}

pub struct Evidence {
    pub data: Value,
    pub sources: Value,
    pub retrieved: u64,
}

fn valid_term(term: &str) -> bool {
    if !term.contains('.') {
        return term
            .chars()
            .all(|c| c.is_alphanumeric() || "-+·".contains(c));
    }
    // Allow semantic version numbers, not hostnames or IPv4 addresses.
    let parts: Vec<_> = term.trim_start_matches(['v', 'V']).split('.').collect();
    (2..=3).contains(&parts.len())
        && parts
            .iter()
            .all(|n| (1..=5).contains(&n.len()) && n.bytes().all(|c| c.is_ascii_digit()))
}
impl Lookup {
    // A model may select a public topic, never a destination or arbitrary context.
    pub fn plan(v: &Value, chat: &[Value]) -> Option<Self> {
        let plan: Self = serde_json::from_value(v.clone()).ok()?;
        let q = match &plan {
            Self::Weather(q) | Self::Wiki(q) | Self::Web(q) => q.trim(),
        };
        let latest = chat.last()?["text"].as_str()?;
        let city = matches!(plan, Self::Weather(_));
        if city && q.is_empty() {
            return Some(Self::Weather(String::new()));
        }
        if q.is_empty()
            || q.chars().count() > if city { 32 } else { 64 }
            || q.to_ascii_lowercase().contains("sk-")
            || q.split(|c: char| !c.is_ascii_digit()).any(|x| x.len() >= 7)
            || !q.split_whitespace().all(valid_term)
        {
            return None;
        }
        if !city {
            // DeepSeek often paraphrases one term. Only send literal words from this turn.
            let terms = q
                .split_whitespace()
                .filter(|term| latest.contains(term))
                .collect::<Vec<_>>()
                .join(" ");
            if !terms.chars().any(char::is_alphanumeric) {
                return None;
            }
            return Some(if matches!(plan, Self::Web(_)) {
                Self::Web(terms)
            } else {
                Self::Wiki(terms)
            });
        }
        if !latest.contains(q)
            && chat.iter().rev().find_map(|m| m["weather_city"].as_str()) != Some(q)
        {
            return None;
        }
        Some(Self::Weather(q.to_owned()))
    }
    pub async fn fetch(&self) -> Result<Evidence, &'static str> {
        let client = Client::builder()
            .user_agent("LunaLocalAssistant/1.0 (personal desktop; reqwest)")
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(9))
            .build()
            .map_err(|_| OFFLINE)?;
        match self {
            Self::Weather(q) if q.is_empty() => Err("你想查哪个城市的天气？"),
            Self::Weather(q) => weather(&client, q).await,
            Self::Wiki(q) => search(&client, q, None).await,
            Self::Web(q) => {
                let key = std::fs::read_to_string(".runtime/brave.key").unwrap_or_default();
                if key.trim().is_empty() {
                    exa(&client, q).await
                } else {
                    search(&client, q, Some(key.trim())).await
                }
            }
        }
    }
}
const OFFLINE: &str = "这次没能连接到查询服务，暂时无法核实信息，请稍后再试。";
const LIMITED: &str = "全网搜索服务目前已达到调用上限，请稍后再试。";
async fn read(req: RequestBuilder) -> Result<Value, &'static str> {
    serde_json::from_slice(&read_bytes(req).await?).map_err(|_| OFFLINE)
}
async fn read_bytes(req: RequestBuilder) -> Result<Vec<u8>, &'static str> {
    let mut res = req.send().await.map_err(|_| OFFLINE)?;
    if res.status() == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return Err(LIMITED);
    }
    if !res.status().is_success() {
        return Err(OFFLINE);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| OFFLINE)? {
        if bytes.len() + chunk.len() > 512_000 {
            return Err(OFFLINE);
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

async fn weather(client: &Client, q: &str) -> Result<Evidence, &'static str> {
    let places = read(
        client
            .get("https://geocoding-api.open-meteo.com/v1/search")
            .query(&[("name", q), ("language", "zh"), ("count", "5")]),
    )
    .await?;
    let p = &places["results"][0];
    let lat = p["latitude"]
        .as_f64()
        .ok_or("没有找到这个地点。请提供城市名，或补充省份、国家。")?;
    let lon = p["longitude"].as_f64().ok_or(OFFLINE)?;
    let request=client.get("https://api.open-meteo.com/v1/forecast")
        .query(&[("latitude",lat),("longitude",lon)])
        .query(&[("timezone","auto"),("forecast_days","7"),
        ("current","temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,precipitation"),
        ("daily","weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset")]);
    let link = request
        .try_clone()
        .ok_or(OFFLINE)?
        .build()
        .map_err(|_| OFFLINE)?
        .url()
        .to_string();
    let forecast = read(request).await?;
    if !forecast["current"]["temperature_2m"].is_number()
        || !forecast["current"]["time"].is_string()
    {
        return Err(OFFLINE);
    }
    Ok(Evidence {
        retrieved: super::now(),
        data: json!({"来源":"Open-Meteo","地点":[&p["country"],&p["admin1"],&p["name"]],"当地天气":forecast,
        "WMO天气代码":"0晴，1大部晴，2局部多云，3阴，45/48雾，51-57毛毛雨或冻毛毛雨，61-65雨，66/67冻雨，71-77雪，80-82阵雨，85/86阵雪，95-99雷暴"}),
        sources: json!([{"title":"Open-Meteo","url":link}]),
    })
}

fn plain(s: &str) -> String {
    scraper::Html::parse_fragment(s)
        .root_element()
        .text()
        .collect::<String>()
        .chars()
        .take(420)
        .collect()
}
// Only the hosted search tool is called. Never follow links returned in results.
async fn exa(client: &Client, q: &str) -> Result<Evidence, &'static str> {
    let bytes = read_bytes(
        client
            .post("https://mcp.exa.ai/mcp?tools=web_search_exa")
            .header("Accept", "application/json, text/event-stream")
            .json(
                &json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{
                    "name":"web_search_exa","arguments":{"query":q,"numResults":5}
                }}),
            ),
    )
    .await?;
    parse_exa(std::str::from_utf8(&bytes).map_err(|_| OFFLINE)?)
}
fn parse_exa(body: &str) -> Result<Evidence, &'static str> {
    let doc: Value = body
        .lines()
        .filter_map(|line| line.strip_prefix("data:"))
        .chain(std::iter::once(body))
        .filter_map(|raw| serde_json::from_str::<Value>(raw).ok())
        .find(|v| v.get("id").is_some())
        .ok_or(OFFLINE)?;
    if doc["result"]["isError"] == true || doc.get("error").is_some() {
        let detail = doc.to_string().to_lowercase();
        return Err(if detail.contains("rate limit") || detail.contains("429") {
            LIMITED
        } else {
            OFFLINE
        });
    }
    let mut rows = Vec::new();
    for part in doc["result"]["content"].as_array().ok_or(OFFLINE)? {
        let Some(text) = part["text"].as_str() else {
            continue;
        };
        let text = text.replace("\r\n", "\n");
        for block in text.trim().trim_start_matches("Title: ").split("\nTitle: ") {
            let Some((meta, desc)) = block
                .split_once("\nHighlights:")
                .or_else(|| block.split_once("\nText:"))
            else {
                continue;
            };
            let mut lines = meta.lines();
            let Some(title) = lines.next() else { continue };
            let Some(url) = lines.next().and_then(|s| s.strip_prefix("URL: ")) else {
                continue;
            };
            let date = lines
                .find_map(|s| s.strip_prefix("Published: "))
                .filter(|s| *s != "N/A");
            rows.push(json!({"title":title,"url":url.trim(),"age":date,"description":desc.trim()}));
        }
    }
    results(&rows, "Exa Search")
}

async fn search(client: &Client, q: &str, key: Option<&str>) -> Result<Evidence, &'static str> {
    let doc = if let Some(token) = key {
        read(
            client
                .get("https://api.search.brave.com/res/v1/web/search")
                .header("X-Subscription-Token", token)
                .query(&[("q", q), ("count", "5"), ("text_decorations", "false")]),
        )
        .await?
    } else {
        read(client.get("https://zh.wikipedia.org/w/api.php").query(&[
            ("action", "query"),
            ("list", "search"),
            ("srsearch", q),
            ("format", "json"),
            ("srlimit", "4"),
            ("utf8", "1"),
        ]))
        .await?
    };
    let rows = if key.is_some() {
        &doc["web"]["results"]
    } else {
        &doc["query"]["search"]
    };
    results(
        rows.as_array().ok_or(OFFLINE)?,
        if key.is_some() {
            "Brave Search"
        } else {
            "中文维基百科"
        },
    )
}
fn results(rows: &[Value], provider: &str) -> Result<Evidence, &'static str> {
    let wiki = provider == "中文维基百科";
    let mut sources: Vec<Value> = vec![];
    let mut excerpts = vec![];
    for item in rows.iter().take(5) {
        let (url, snippet) = if let Some(id) = item["pageid"].as_u64().filter(|_| wiki) {
            (
                format!("https://zh.wikipedia.org/?curid={id}"),
                &item["snippet"],
            )
        } else if !wiki {
            let Some(url) = item["url"]
                .as_str()
                .and_then(|s| reqwest::Url::parse(s).ok())
                .filter(|u| {
                    u.scheme() == "https"
                        && u.domain().is_some_and(|d| {
                            d.contains('.') && !d.ends_with(".local") && !d.ends_with(".localhost")
                        })
                        && u.username().is_empty()
                        && u.password().is_none()
                })
            else {
                continue;
            };
            (url.to_string(), &item["description"])
        } else {
            continue;
        };
        let (Some(title), Some(snippet)) = (item["title"].as_str(), snippet.as_str()) else {
            continue;
        };
        let title = plain(title);
        let excerpt = plain(snippet);
        if title.trim().is_empty()
            || excerpt.trim().is_empty()
            || sources.iter().any(|s| s["url"] == url)
        {
            continue;
        }
        let domain = reqwest::Url::parse(&url)
            .ok()
            .and_then(|u| u.domain().map(str::to_owned));
        sources.push(json!({"title":title,"url":url}));
        excerpts.push(json!({"编号":sources.len(),"网站":domain,"标题":title,"摘要":excerpt,"时间":item["age"]}));
    }
    if sources.is_empty() {
        return Err("没有查到可靠结果，试试换一个具体的关键词。");
    }
    Ok(Evidence {
        retrieved: super::now(),
        data: json!({"来源":provider,"检索结果":excerpts}),
        sources: json!(sources),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn constrain_queries() {
        let chat = [
            json!({"weather_city":"上海"}),
            json!({"user":true,"text":"明天呢？查一下月球"}),
        ];
        let plan = |kind: &str, q: &str| Lookup::plan(&json!({"kind":kind,"query":q}), &chat);
        assert_eq!(
            plan("weather", "上海"),
            Some(Lookup::Weather("上海".into()))
        );
        assert_eq!(plan("wiki", "月球"), Some(Lookup::Wiki("月球".into())));
        assert!(plan("web", "上海").is_none());
        assert!(plan("web", "https://localhost").is_none());
        assert!(plan("weather", "北京").is_none());
        assert!(plan("commands", "月球").is_none());
    }
    #[test]
    fn real_search_queries() {
        let plan = |q: &str| {
            Lookup::plan(
                &json!({"kind":"web","query":q}),
                &[
                    json!({"text":"上海博物馆东馆，几点开放、几点停止入馆，周几闭馆？核对官网 Python 3.14.0 127.0.0.1 sk-abc"}),
                ],
            )
        };
        assert_eq!(
            plan("上海博物馆东馆 开放时间 停止入馆 闭馆 官网"),
            Some(Lookup::Web("上海博物馆东馆 停止入馆 闭馆 官网".into()))
        );
        assert_eq!(
            plan("Python 3.14.0"),
            Some(Lookup::Web("Python 3.14.0".into()))
        );
        for unsafe_q in [
            "Python 127.0.0.1",
            "sk-abc",
            "Python example.org",
            "不存在的内容",
        ] {
            assert!(plan(unsafe_q).is_none())
        }
    }
    #[test]
    fn parse_search_results_and_limits() {
        let response = json!({"id":1,"result":{"content":[{"text":"Title: A\nURL: https://example.org/\nPublished: N/A\nHighlights:\nFirst\nTitle: B\nURL: javascript:bad\nHighlights:\nBad\nTitle: C\nURL: https://example.org/\nHighlights:\nRepeated\nTitle: D\nURL: https://example.com/\nHighlights:\nSecond"}]}});
        for msg in [
            response.to_string(),
            format!("event: message\ndata: {response}\n\n"),
        ] {
            let found = parse_exa(&msg).unwrap();
            assert_eq!(found.sources.as_array().unwrap().len(), 2);
            assert_eq!(found.data["检索结果"][1]["编号"], 2);
            assert_eq!(found.data["检索结果"][1]["网站"], "example.com");
        }
        assert_eq!(
            parse_exa(r#"{"id":1,"error":{"message":"rate limit"}}"#).err(),
            Some(LIMITED)
        );
    }
    #[tokio::test]
    #[ignore = "calls Exa hosted web search"]
    async fn web_lookup() {
        let found = exa(
            &Client::builder()
                .timeout(Duration::from_secs(12))
                .build()
                .unwrap(),
            "Rust 编程语言 官方文档",
        )
        .await
        .unwrap();
        assert!(found.sources.as_array().unwrap().len() >= 2);
        assert!(found.data.to_string().to_lowercase().contains("rust"));
    }
    #[tokio::test]
    #[ignore = "uses public weather and encyclopedia APIs"]
    async fn online_lookup() {
        let w = Lookup::Weather("上海".into()).fetch().await.unwrap();
        assert_eq!(
            w.data["当地天气"]["daily"]["time"]
                .as_array()
                .unwrap()
                .len(),
            7
        );
        assert!(w.data["地点"].to_string().contains("上海"));
        let e = Lookup::Wiki("月球".into()).fetch().await.unwrap();
        assert!(e.data.to_string().contains("月球"));
        assert!(
            e.sources[0]["url"]
                .as_str()
                .unwrap()
                .starts_with("https://zh.wikipedia.org/")
        );
    }
}
