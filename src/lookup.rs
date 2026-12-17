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
        let safe = !q.is_empty()
            && q.chars().count() <= if city { 32 } else { 64 }
            && q.chars().all(|c| c.is_alphanumeric() || " -+·".contains(c))
            && !q.to_ascii_lowercase().contains("sk-")
            && !q.split(|c: char| !c.is_ascii_digit()).any(|x| x.len() >= 7)
            && q.split_whitespace().all(|term| {
                latest.contains(term)
                    || (city
                        && chat.iter().rev().find_map(|m| m["weather_city"].as_str()) == Some(q))
            });
        if !safe {
            return None;
        }
        Some(match plan {
            Self::Weather(_) => Self::Weather(q.to_owned()),
            Self::Wiki(_) => Self::Wiki(q.to_owned()),
            Self::Web(_) => Self::Web(q.to_owned()),
        })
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
                    let mut evidence=search(&client,q,None).await.map_err(|_|"目前只接入了天气和百科，百科没查到相关资料。全网搜索需要配置 Brave Search 密钥。")?;
                    evidence.data["限制"] = json!(
                        "仅查到百科摘要，全网搜索尚未配置。不能据此确认实时动态，回复时说明此限制。"
                    );
                    Ok(evidence)
                } else {
                    search(&client, q, Some(key.trim())).await
                }
            }
        }
    }
}
const OFFLINE: &str = "这次没能连接到查询服务，暂时无法核实信息，请稍后再试。";
async fn read(req: RequestBuilder) -> Result<Value, &'static str> {
    let mut res = req.send().await.map_err(|_| OFFLINE)?;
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
    serde_json::from_slice(&bytes).map_err(|_| OFFLINE)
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
    let mut sources = vec![];
    let mut excerpts = vec![];
    for item in rows.as_array().ok_or(OFFLINE)?.iter().take(5) {
        let (url, snippet) = if let Some(id) = item["pageid"].as_u64().filter(|_| key.is_none()) {
            (
                format!("https://zh.wikipedia.org/?curid={id}"),
                &item["snippet"],
            )
        } else if key.is_some() {
            let Some(url) = item["url"]
                .as_str()
                .and_then(|s| reqwest::Url::parse(s).ok())
                .filter(|u| {
                    u.scheme() == "https"
                        && u.has_host()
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
        sources.push(json!({"title":title,"url":url}));
        excerpts.push(json!({"标题":title,"摘要":plain(snippet),"时间":item["age"]}));
    }
    if sources.is_empty() {
        return Err("没有查到可靠结果，试试换一个具体的关键词。");
    }
    Ok(Evidence {
        retrieved: super::now(),
        data: json!({"来源":if key.is_some(){"Brave Search"}else{"中文维基百科"},"检索结果":excerpts}),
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
