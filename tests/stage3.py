# Stage 3: stock, barcode, credit book, order link, tokens, Swiggy/Zomato, members, fees, appointments.
import json,urllib.request,sys,datetime
import os; B=os.environ.get("ONENODE_BASE","http://127.0.0.1:8787")
def call(p,body=None,tok=None):
    req=urllib.request.Request(B+p,data=None if body is None else json.dumps(body).encode(),method="GET" if body is None else "POST",headers={"Content-Type":"application/json",**({"Authorization":"Bearer "+tok} if tok else {})})
    try: r=urllib.request.urlopen(req);return r.status,json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e: return e.code,json.loads(e.read() or b"{}")
fails=0
def check(name,cond,extra=""):
    global fails
    print(("PASS " if cond else "FAIL ")+name,"" if cond else extra)
    if not cond: fails+=1
A=call("/api/admin/login",{"password":"onenode-admin-dev"})[1]["token"]
def shop(code,typ,feats):
    rid=call("/api/public/request",{"business_type":typ,"features":feats,"plan_years":1,"owner_name":"Owner","shop_name":code.title(),"phone":"9876543210"})[1]["request_id"]
    k=call(f"/api/admin/requests/{rid}/approve",{"shop_code":code},A)[1]["licence_key"]
    return call("/api/app/setup-owner",{"key":k,"username":"owner","password":"owner123"})[1]["token"]
R=shop("kirana","retail",["stock","barcode","credit","order_link","staff"])
X=shop("plainshop","retail",[])
# --- products with stock + barcode
st,r=call("/api/app/items",{"name":"Aashirvaad Atta 5kg","price":265,"category":"Grocery","barcode":"8901725133917","track_stock":True,"stock":10,"low_stock":3,"unit":"pkt"},R); atta=r["id"]
check("product with stock+barcode",st==200)
st,r=call("/api/app/items",{"name":"Dup","price":5,"barcode":"8901725133917"},R); check("duplicate barcode refused",st==400,r)
st,r=call("/api/app/items",{"name":"Parle-G","price":10,"barcode":"8901719101038","track_stock":True,"stock":5,"low_stock":2},R); parle=r["id"]
st,r=call("/api/app/items",{"name":"Carry bag","price":5},R); bag=r["id"]
call("/api/app/items",{"name":"Tea","price":10,"barcode":"123","track_stock":True,"stock":9},X)
it=[i for i in call("/api/app/boot",tok=X)[1]["items"]][0]; check("plain shop: no stock/barcode saved",it["stock"] is None and it["barcode"] is None,it)
st,r=call("/api/app/bills",{"lines":[{"item_id":parle,"qty":4},{"item_id":bag,"qty":1}],"pay_mode":"cash"},R)
check("sale lowers stock & warns low",st==200 and [x["name"] for x in r["low_stock"]]==["Parle-G"],r)
b1=r["bill"]
st,s=call("/api/app/stock",tok=R); stk={i["name"]:i["stock"] for i in s["items"]}
check("stock list",stk["Parle-G"]==1 and stk["Aashirvaad Atta 5kg"]==10 and stk["Carry bag"] is None and s["low"]==1,s)
check("restock +24",call(f"/api/app/items/{parle}/stock",{"qty":24,"note":"From distributor"},R)[1].get("stock")==25)
check("count correction",call(f"/api/app/items/{parle}/stock",{"mode":"count","count":23},R)[1].get("stock")==23)
check("plain shop no stock page",call("/api/app/stock",tok=X)[0]==403)
# --- credit book
st,c=call("/api/app/customers",{"name":"Lakshmi","phone":"9840012345"},R); cust=c["id"]
check("dup phone refused",call("/api/app/customers",{"name":"L2","phone":"9840012345"},R)[0]==400)
check("credit needs customer",call("/api/app/bills",{"lines":[{"item_id":atta,"qty":1}],"pay_mode":"credit"},R)[0]==400)
st,r=call("/api/app/bills",{"lines":[{"item_id":atta,"qty":2}],"pay_mode":"credit","customer_id":cust},R); cb=r["bill"]
check("credit bill",st==200 and cb["pay_mode"]=="credit" and cb["total"]==530,r)
check("balance 530",[x for x in call("/api/app/customers",tok=R)[1]["customers"] if x["id"]==cust][0]["balance"]==530)
check("part payment",call(f"/api/app/customers/{cust}/pay",{"amount":200,"mode":"upi"},R)[1].get("balance")==330)
st,r=call(f"/api/app/bills/{cb['id']}/edit",{"owner_password":"owner123","lines":[{"item_id":atta,"qty":1}]},R)
check("edit credit bill lowers balance",st==200 and call(f"/api/app/customers/{cust}",tok=R)[1]["customer"]["balance"]==65,r)
check("edit puts stock back",{i["name"]:i["stock"] for i in call("/api/app/stock",tok=R)[1]["items"]}["Aashirvaad Atta 5kg"]==9)
check("can't remove customer who owes",call(f"/api/app/customers/{cust}/delete",{},R)[0]==400)
check("plain shop: credit refused",call("/api/app/bills",{"lines":[{"item_id":it["id"],"qty":1}],"pay_mode":"credit","customer_id":cust},X)[0] in (400,403))
check("other shop's customer refused",call("/api/app/bills",{"lines":[{"item_id":it["id"],"qty":1}],"customer_id":cust},X)[0]==400)
# cancel cash bill restores stock
call(f"/api/app/bills/{b1['id']}/cancel",{"owner_password":"owner123"},R)
check("cancel restores stock",{i["name"]:i["stock"] for i in call("/api/app/stock",tok=R)[1]["items"]}["Parle-G"]==27)
# --- order link
st,l=call("/api/app/link",tok=R); path=l["path"]; tok=path.split("/")[-1]
check("link made",st==200 and path.startswith("/o/kirana/"))
st,m=call(f"/api/shop/kirana/{tok}"); check("link menu",st==200 and len(m["items"])==3 and m["source"]=="link",m)
check("wrong link token",call("/api/shop/kirana/0123456789abcdef")[0]==404)
check("order needs phone",call(f"/api/shop/kirana/{tok}/order",{"name":"Ravi","lines":[{"item_id":atta,"qty":1}]})[0]==400)
st,o=call(f"/api/shop/kirana/{tok}/order",{"name":"Ravi","phone":"9000000001","lines":[{"item_id":atta,"qty":1},{"item_id":parle,"qty":3}],"note":"Ring the bell"})
check("order placed",st==200 and o["total"]==295,o)
check("delivery off by default",call(f"/api/shop/kirana/{tok}/order",{"name":"R","phone":"9000000001","kind":"delivery","lines":[{"item_id":bag,"qty":1}]})[0]==200)
W=call("/api/app/web-orders",tok=R)[1]["orders"]; check("staff see orders",len(W)==2 and all(w["kind"]=="pickup" for w in W),W)
wid=[w for w in W if w["total"]==295][0]["id"]
check("bill before accept refused",call(f"/api/app/web-orders/{wid}/bill",{},R)[0]==400)
call(f"/api/app/web-orders/{wid}/accept",{},R); call(f"/api/app/web-orders/{wid}/ready",{},R)
check("customer sees ready",call(f"/api/shop/status/{o['token']}")[1]["order"]["status"]=="ready")
st,r=call(f"/api/app/web-orders/{wid}/bill",{"pay_mode":"upi"},R); check("bill the order",st==200 and r["bill"]["channel"]=="link" and r["bill"]["total"]==295,r)
check("customer sees done",call(f"/api/shop/status/{o['token']}")[1]["order"]["status"]=="done")
check("new link retires old",call("/api/app/link?new=1",tok=R)[0]==200 and call(f"/api/shop/kirana/{tok}")[0]==404)
rep=call("/api/app/day-report",tok=R)[1]["report"]
check("report: credit + collections + channel",rep["credit_given"]==265 and rep["credit_collected"]["upi"]==200 and rep["channels"]["link"]["amount"]==295 and rep["cancelled"]==1,rep)

# --- takeaway: tokens, Swiggy, counter QR
K=shop("juicebar","takeaway",["tokens","online_orders","qr_menu","parcel"])
call("/api/app/settings",{"parcel_charge":"10"},K)
jid=call("/api/app/items",{"name":"Mosambi Juice","price":60},K)[1]["id"]
t1=call("/api/app/bills",{"lines":[{"item_id":jid,"qty":1}],"order_type":"takeaway","pay_mode":"cash"},K)[1]["bill"]
t2=call("/api/app/bills",{"lines":[{"item_id":jid,"qty":2}],"order_type":"takeaway","channel":"swiggy","pay_mode":"cash"},K)[1]["bill"]
check("token numbers",t1["token_no"]==1 and t2["token_no"]==2)
check("parcel only on shop orders",t1["extra"]==10 and t2["extra"]==0,(t1["extra"],t2["extra"]))
check("swiggy paid online",t2["channel"]=="swiggy" and t2["pay_mode"]=="online")
check("no swiggy without feature",call("/api/app/bills",{"lines":[{"item_id":it["id"],"qty":1}],"channel":"swiggy"},X)[1]["bill"]["channel"]=="shop")
lk=call("/api/app/link",tok=K)[1]["path"].split("/")[-1]
st,o=call(f"/api/shop/juicebar/{lk}/order",{"lines":[{"item_id":jid,"qty":1}]}); check("counter QR order (no name needed)",st==200,o)
rep=call("/api/app/day-report",tok=K)[1]["report"]; check("report online + channels",rep["online"]==120 and rep["channels"]["swiggy"]["bills"]==1,rep)

# --- service: members, fees, appointments
G=shop("fitgym","service",["members","fees","appointments","staff"])
today=call("/api/app/day-report",tok=G)[1]["report"]["day"]
st,r=call("/api/app/members",{"name":"Arjun","phone":"9876500001","plan":"Monthly","fee":1000,"joined":"2026-10-01","next_due":"2026-11-01"},G); arj=r["id"]
call("/api/app/members",{"name":"Divya","plan":"Quarterly","fee":2700,"months":3},G)
M=call("/api/app/members",tok=G)[1]; st_={x["name"]:x["state"] for x in M["members"]}
check("member states",st_=={"Arjun":"overdue","Divya":"due"} and M["counts"]["overdue"]==1 and M["due_amount"]==1000,M)
st,r=call(f"/api/app/members/{arj}/collect",{"pay_mode":"upi","periods":2},G)
check("collect 2 months",st==200 and r["bill"]["total"]==2000 and r["next_due"]=="2027-01-01" and r["bill"]["member_id"]==arj,r)
check("fee bill can't be edited",call(f"/api/app/bills/{r['bill']['id']}/edit",{"owner_password":"owner123","lines":[]},G)[0]==400)
check("member history",len(call(f"/api/app/members/{arj}",tok=G)[1]["payments"])==1)
check("arjun now paid",[x for x in call("/api/app/members",tok=G)[1]["members"] if x["name"]=="Arjun"][0]["state"]=="paid")
check("plain shop no members",call("/api/app/members",tok=X)[0]==403)
st,a=call("/api/app/appointments",{"day":today,"time":"18:00","minutes":60,"name":"Arjun","service":"PT session","staff":"Karthik"},G); ap=a["id"]
check("book",st==200)
check("clash warned",call("/api/app/appointments",{"day":today,"time":"18:30","name":"Divya","staff":"Karthik"},G)[0]==409)
check("other trainer ok",call("/api/app/appointments",{"day":today,"time":"18:30","name":"Divya","staff":"Priya"},G)[0]==200)
check("force double booking",call("/api/app/appointments",{"day":today,"time":"18:30","name":"Sam","staff":"Karthik","force":True},G)[0]==200)
check("past date refused",call("/api/app/appointments",{"day":"2020-01-01","time":"10:00","name":"x"},G)[0]==400)
call(f"/api/app/appointments/{ap}/status",{"status":"done"},G)
A_=call("/api/app/appointments",tok=G)[1]; check("day list",len(A_["appointments"])==3 and A_["appointments"][0]["status"]=="done",A_)
check("other shop can't change it",call(f"/api/app/appointments/{ap}/status",{"status":"cancelled"},R)[0] in (403,404))
print("\n%d failed"%fails); sys.exit(1 if fails else 0)
