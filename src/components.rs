use super::{Api, Member};
use axum::{Extension, Json};
use serde_json::{Value, json};

pub const ID: i32 = -2;

pub async fn list(Extension(me): Extension<Member>) -> Api<Json<Value>> {
    me.check(ID)?;
    Ok(Json(json!([
        {"name":"操作按钮","category":"基础","html":r##"<button type="button" style="border:0;border-radius:10px;background:#6454ec;color:white;padding:11px 22px;font-size:14px;cursor:pointer">＋ 新增记录</button>"##},
        {"name":"状态标签","category":"基础","html":r##"<div style="display:flex;gap:8px;font:13px sans-serif">
  <span style="padding:5px 10px;border-radius:18px;color:#067660;background:#ddf7ef">● 已完成</span>
  <span style="padding:5px 10px;border-radius:18px;color:#5551cf;background:#edeaff">● 进行中</span>
</div>"##},
        {"name":"搜索框","category":"表单","html":r##"<input type="search" aria-label="搜索" placeholder="搜索关键词…" style="box-sizing:border-box;width:100%;max-width:230px;border:1px solid #d6daea;border-radius:10px;padding:11px 14px;font-size:14px;outline-color:#6754ec">"##},
        {"name":"消息开关","category":"表单","html":r##"<label style="display:flex;align-items:center;gap:10px;font:14px sans-serif;color:#35405a;cursor:pointer">
  <input type="checkbox" checked style="width:18px;height:18px;accent-color:#6454ec">接收消息通知
</label>"##},
        {"name":"指标卡片","category":"数据展示","html":r##"<div style="width:164px;padding:14px 18px;background:white;border:1px solid #e5e6f3;border-radius:12px;font:13px sans-serif;color:#65708b">
  本月订单
  <div style="margin-top:6px;display:flex;align-items:center;justify-content:space-between">
    <strong style="font-size:24px;color:#202746">1,280</strong>
    <span style="color:#09856e">↑ 12.6%</span>
  </div>
</div>"##},
        {"name":"任务进度","category":"数据展示","html":r##"<div style="width:100%;max-width:220px;font:14px sans-serif;color:#35405a">
  <div style="display:flex;justify-content:space-between;margin-bottom:8px">开发进度 <strong>75%</strong></div>
  <progress aria-label="开发进度" value="75" max="100" style="width:100%;accent-color:#6454ec"></progress>
</div>"##},
        grid("订单明细",json!(["订单号","客户","金额","状态"]),json!([
            ["SO-106","云海",3200,"已发货"],["SO-105","星河",1860,"待付款"],["SO-104","清禾",960,"已完成"],
            ["SO-103","云海",4500,"待发货"],["SO-102","远山",2800,"已完成"],["SO-101","南风",1200,"已发货"]
        ])),
        grid("库存台账",json!(["商品","仓库","库存","安全库存"]),json!([
            ["显示器","华东",36,20],["键盘","华南",18,25],["扩展坞","华东",42,10],
            ["耳机","华北",62,20],["鼠标","华东",86,50],["摄像头","华南",9,12]
        ])),
        chart("月度销售额","column","万元",&[("1月",42),("2月",68),("3月",54),("4月",80),("5月",72),("6月",95)]),
        chart("渠道转化率","bar","%",&[("门店",86),("官网",65),("分销",49),("社群",32)])
    ])))
}

fn grid(name: &str, columns: Value, data: Value) -> Value {
    let js = include_str!("../node_modules/gridjs/dist/gridjs.umd.js")
        .split("//# sourceMappingURL=")
        .next()
        .unwrap();
    let css = include_str!("../node_modules/gridjs/dist/theme/mermaid.min.css");
    let license = concat!(
        include_str!("../node_modules/gridjs/LICENSE"),
        "\n",
        include_str!("../node_modules/preact/LICENSE")
    );
    let html = format!(
        r#"<div style="font:14px system-ui;color:#303556">
<div></div>
<script type="application/json">
{{
  "columns": {columns},
  "data": {data}
}}
</script>
<style>{css}
.gridjs-container .gridjs-search,.gridjs-search input.gridjs-input{{width:100%;box-sizing:border-box}}
.gridjs-container :is(td.gridjs-td,th.gridjs-th){{padding:10px;white-space:nowrap;font-size:13px}}
.gridjs-container th.gridjs-th{{background:#f3f4ff}}
.gridjs-container .gridjs-footer{{padding:9px 6px}}
.gridjs-container .gridjs-pages button{{padding:5px 8px}}
@media(max-width:390px){{
  .gridjs-container :is(td.gridjs-td,th.gridjs-th){{padding:9px 3px;font-size:12px}}
  .gridjs-container th.gridjs-th-sort .gridjs-th-content{{width:calc(100% - 12px)}}
  .gridjs-container button.gridjs-sort{{width:11px}}
}}
</style>
<!-- Grid.js 6.2.0 / Preact
{license} -->
<script>{js}</script>
<script>
new gridjs.Grid({{
  ...JSON.parse(document.currentScript.parentElement.querySelector('script[type="application/json"]').textContent),
  search: {{debounceTimeout: 100}}, sort: true, autoWidth: false,
  pagination: {{limit: 3, summary: false}},
  language: {{
    search: {{placeholder: "搜索{name}…"}},
    pagination: {{previous: "上一页", next: "下一页", page: n => "第 " + n + " 页"}},
    sort: {{sortAsc:"升序",sortDesc:"降序"}},
    noRecordsFound: "没有匹配的记录"
  }}
}}).render(document.currentScript.parentElement.firstElementChild);
</script></div>"#
    );
    json!({"name":name,"category":"业务表格","library":"Grid.js","version":"6.2.0","repo":"https://github.com/grid-js/gridjs","html":html})
}

fn chart(name: &str, kind: &str, unit: &str, points: &[(&str, u8)]) -> Value {
    let css = include_str!("../node_modules/charts.css/dist/charts.min.css");
    let license = include_str!("../node_modules/charts.css/LICENSE");
    let rows=points.iter().map(|(label,value)|format!(r#"    <tr><th scope="row">{label}</th><td style="--size:calc({value} / 100)"><span class="data" style="color:white;padding:3px 6px;font-weight:600">{value}</span></td></tr>"#)).collect::<Vec<_>>().join("\n");
    let html = format!(
        r#"<figure style="font:13px system-ui;color:#353a58;margin:0">
  <figcaption style="margin-bottom:16px;font-weight:600">{name}（{unit}）</figcaption>
  <table aria-label="{name}" class="charts-css {kind} show-labels show-primary-axis data-spacing-5" style="height:208px;--color:#6759dc;--labels-size:40px;--data-color:white">
  <tbody>
{rows}
  </tbody>
  </table>
</figure>
<!-- Charts.css 1.2.0
{license} -->
<style>{css}</style>"#
    );
    json!({"name":name,"category":"业务图表","library":"Charts.css","version":"1.2.0","repo":"https://github.com/ChartsCSS/charts.css","html":html})
}
