"""Pricing checks: the server works out the quote; admin can change prices and the final fee."""
import json,urllib.request
import os; B=os.environ.get("ONENODE_BASE","http://127.0.0.1:8787")
def call(p,body=None,tok=None):
    req=urllib.request.Request(B+p,data=None if body is None else json.dumps(body).encode(),method="GET" if body is None else "POST",headers={"Content-Type":"application/json",**({"Authorization":"Bearer "+tok} if tok else {})})
    try: r=urllib.request.urlopen(req);return r.status,json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e: return e.code,json.loads(e.read() or b"{}")
# Full cafe, 2 years: base 2250 (KOT + QR included) + tables 150 + parcel 100 + staff 150 = 2650/yr; x2 = 5300; 5% off = 265 -> 5035
st,r=call("/api/public/request",{"business_type":"cafe","features":["tables","parcel","kitchen","qr_menu","staff","online_orders"],"plan_years":2,"owner_name":"Test","shop_name":"Full Cafe","phone":"9876543210","quote_total":1})
q=r["quote"]; print("full cafe 2y:",q["per_year"],q["gross"],q["discount"],q["total"]); assert (q["per_year"],q["total"])==(2650,5035)
st,r=call("/api/public/request",{"business_type":"takeaway","features":[],"plan_years":1,"owner_name":"T","shop_name":"Basic","phone":"9876543210"})
print("basic takeaway 1y:",r["quote"]["total"]); assert r["quote"]["total"]==700
st,r=call("/api/public/request",{"business_type":"retail","features":["stock","barcode","not_a_feature"],"plan_years":3,"owner_name":"R","shop_name":"Retail","phone":"9876543210"})
print("retail 3y:",r["quote"]["per_year"],r["quote"]["total"],r["features"]); assert r["quote"]["total"]==round(1150*3*0.9)
A=call("/api/admin/login",{"password":"onenode-admin-dev"})[1]["token"]
print("bad price",call("/api/admin/prices",{"prices":{"discount:2":95}},A))
call("/api/admin/prices",{"prices":{"feature:tables":400}},A)
st,r=call("/api/public/request",{"business_type":"cafe","features":["tables"],"plan_years":1,"owner_name":"N","shop_name":"New price","phone":"9876543210"})
print("after price change:",r["quote"]["total"]); assert r["quote"]["total"]==2650
reqs=call("/api/admin/requests",tok=A)[1]["requests"]; full=[x for x in reqs if x["shop_name"]=="Full Cafe"][0]
print("stored quote on request:",full["quote_total"])
st,d=call(f"/api/admin/requests/{full['id']}/approve",{"shop_code":"fullcafe","fee":3000},A); print("approved with agreed fee:",d["fee"],"calculated:",d["quote"]["total"])
key=d["licence_key"]; t=call("/api/app/setup-owner",{"key":key,"password":"abcdef"})[1]["token"]
print("fee in My shop:",call("/api/app/boot",tok=t)[1]["profile"]["fee"])
print("ALL PRICING CHECKS PASSED")
