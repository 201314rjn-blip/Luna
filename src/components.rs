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
</div>"##}
    ])))
}
