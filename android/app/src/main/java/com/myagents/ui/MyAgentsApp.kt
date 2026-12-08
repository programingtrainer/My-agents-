package com.myagents.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.animation.*
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.myagents.BuildConfig
import com.myagents.data.ApiClient
import com.myagents.data.SessionStore
import kotlinx.coroutines.launch
import org.json.JSONObject

private enum class AppScreen { LOGIN, PASSCODE_LOGIN, DASHBOARD, INTEGRATIONS, ROUTER, AGENTS, AGENT_DETAIL }
private data class Agent(val id:String,val name:String,val group:String,val center:String,val approval:Boolean)
private val bg=Color(0xFF070B14)
private val panel=Color(0xFF111C2B)
private val cyan=Color(0xFF35C8FF)
private val muted=Color(0xFF9BAFC4)
private val brains=listOf("openai" to "ChatGPT","gemini" to "Gemini","groq" to "Groq")
private val services=listOf(
 "openai" to "OpenAI / ChatGPT","gemini" to "Google Gemini","groq" to "Groq",
 "github" to "GitHub","cloudflare" to "Cloudflare","huggingface" to "Hugging Face",
 "telegram" to "Telegram Bot","discord" to "Discord","slack" to "Slack","notion" to "Notion",
 "supabase" to "Supabase","firebase" to "Firebase","tavily" to "Tavily Search","resend" to "Resend Email"
)

@Composable
fun MyAgentsApp(){
 val context= LocalContext.current
 val scope= rememberCoroutineScope()
 var token by remember { mutableStateOf(SessionStore.read(context)) }
 var screen by remember { mutableStateOf(if(token==null) AppScreen.LOGIN else AppScreen.DASHBOARD) }
 var busy by remember { mutableStateOf(false) }
 var message by remember { mutableStateOf<String?>(null) }
 var agents by remember { mutableStateOf<List<Agent>>(emptyList()) }
 var selectedAgent by remember { mutableStateOf<Agent?>(null) }

 LaunchedEffect(token){
  val t=token ?: return@LaunchedEffect
  try{
   ApiClient.request("GET","/v1/auth/me",token=t)
   val a=ApiClient.request("GET","/v1/agents",token=t).optJSONArray("agents")
   agents=(0 until (a?.length()?:0)).mapNotNull { i ->
    val x=a?.optJSONObject(i) ?: return@mapNotNull null
    Agent(x.optString("id"),x.optString("name"),x.optString("group"),x.optString("center"),x.optBoolean("requiresApproval",true))
   }
  }catch(_:Exception){ SessionStore.clear(context);token=null;screen=AppScreen.LOGIN }
 }
 fun authenticate(path:String,body:JSONObject){
  scope.launch{ busy=true;message=null
   try{val r=ApiClient.request("POST",path,body);val t=r.getString("token");SessionStore.save(context,t);token=t;screen=AppScreen.DASHBOARD}
   catch(e:Exception){message=e.message?: "Sign in failed"} finally{busy=false}
  }
 }
 Column(Modifier.fillMaxSize().background(bg).padding(18.dp)){
  Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween){
   Column { Text("MY AGENTS",color=cyan,fontSize=13.sp,letterSpacing=3.sp);Text("CYBER COMMAND",color=Color.White,style=MaterialTheme.typography.headlineMedium) }
   if(token!=null) Text("● ONLINE",color=Color(0xFF65E6B3),fontSize=11.sp)
  }
  Spacer(Modifier.height(14.dp))
  AnimatedContent(targetState=screen,label="screen") { current ->
   when(current){
    AppScreen.LOGIN -> AuthPanel(busy,message,{e,p->authenticate("/v1/auth/login",JSONObject().put("email",e).put("password",p))},{
      try{context.startActivity(Intent(Intent.ACTION_VIEW,Uri.parse(BuildConfig.API_BASE_URL.trimEnd('/')+"/")))}catch(_:Exception){message="Could not open website"}
    },{screen=AppScreen.PASSCODE_LOGIN})
    AppScreen.PASSCODE_LOGIN -> PasscodePanel(busy,message,{authenticate("/v1/boss-passcode/login",JSONObject().put("passcode",it))},{screen=AppScreen.LOGIN})
    AppScreen.DASHBOARD -> Dashboard(agents.size,{screen=AppScreen.INTEGRATIONS},{screen=AppScreen.ROUTER},{screen=AppScreen.AGENTS},{
      scope.launch{try{token?.let{ApiClient.request("POST","/v1/auth/logout",token=it)}}catch(_:Exception){};SessionStore.clear(context);token=null;screen=AppScreen.LOGIN}
    })
    AppScreen.INTEGRATIONS -> Integrations(token.orEmpty()){screen=AppScreen.DASHBOARD}
    AppScreen.ROUTER -> Router(token.orEmpty(),null){screen=AppScreen.DASHBOARD}
    AppScreen.AGENTS -> AgentDirectory(agents,{screen=AppScreen.DASHBOARD}){selectedAgent=it;screen=AppScreen.AGENT_DETAIL}
    AppScreen.AGENT_DETAIL -> selectedAgent?.let{AgentProfile(it,token.orEmpty()){screen=AppScreen.AGENTS}} ?: run{screen=AppScreen.AGENTS}
   }
  }
 }
}

@Composable private fun AuthPanel(busy:Boolean,msg:String?,submit:(String,String)->Unit,website:()->Unit,passcode:()->Unit){
 var email by remember{mutableStateOf("")};var password by remember{mutableStateOf("")}
 Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()),verticalArrangement=Arrangement.spacedBy(12.dp)){
  Card(colors=CardDefaults.cardColors(containerColor=panel)){Column(Modifier.padding(18.dp),verticalArrangement=Arrangement.spacedBy(10.dp)){
   Text("Sign in",color=Color.White,style=MaterialTheme.typography.headlineSmall)
   Text("Open your personal MY AGENTS workspace.",color=muted)
   OutlinedTextField(email,{email=it},Modifier.fillMaxWidth(),label={Text("Email")},singleLine=true)
   OutlinedTextField(password,{password=it},Modifier.fillMaxWidth(),label={Text("Password")},visualTransformation=PasswordVisualTransformation(),singleLine=true)
   if(msg!=null)Text(msg,color=Color(0xFFFF8A80))
   Button({submit(email.trim(),password)},Modifier.fillMaxWidth(),enabled=!busy&&email.isNotBlank()&&password.length>=12){if(busy)CircularProgressIndicator(Modifier.size(18.dp)) else Text("SIGN IN")}
   TextButton(website,Modifier.fillMaxWidth()){Text("Create account on website")}
   TextButton(passcode,Modifier.fillMaxWidth()){Text("Sign in with Boss Passcode")}
  }}
 }
}
@Composable private fun PasscodePanel(busy:Boolean,msg:String?,submit:(String)->Unit,back:()->Unit){
 var code by remember{mutableStateOf("")}
 Column(Modifier.fillMaxSize(),verticalArrangement=Arrangement.spacedBy(12.dp)){
  PageHeader("BOSS PASSCODE",back)
  OutlinedTextField(code,{code=it.uppercase()},Modifier.fillMaxWidth(),label={Text("Boss Passcode")},visualTransformation=PasswordVisualTransformation())
  if(msg!=null)Text(msg,color=Color(0xFFFF8A80))
  Button({submit(code)},Modifier.fillMaxWidth(),enabled=!busy&&code.isNotBlank()){Text("ENTER MY AGENTS")}
 }
}
@Composable private fun Dashboard(count:Int,integrations:()->Unit,router:()->Unit,agents:()->Unit,logout:()->Unit){
 Column(Modifier.fillMaxSize()){
  Text("YOUR AI COMMAND NETWORK",color=muted)
  Spacer(Modifier.height(12.dp))
  Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){
   Button(integrations,Modifier.weight(1f)){Text("🔌 API CENTER",fontSize=12.sp)}
   Button(router,Modifier.weight(1f)){Text("📡 ROUTER / WIFI",fontSize=12.sp)}
  }
  Button(agents,Modifier.fillMaxWidth()){Text("🤖 OPEN AGENTS  •  $count")}
  OutlinedButton(logout,Modifier.fillMaxWidth()){Text("Sign out")}
  Spacer(Modifier.height(12.dp))
  Text("COMMAND CENTERS",color=cyan)
  Spacer(Modifier.height(8.dp))
  val centers=listOf("Group Center" to "70 specialist agents","Chief Agent" to "Sayed • Central coordination","Secretariat" to "Sarah • Tasks and organization","Special Operations" to "Authorized security and defense","Innovation Center" to "Research and creative problem solving")
  LazyColumn(verticalArrangement=Arrangement.spacedBy(10.dp)){items(centers){(name,desc)->
   Card(Modifier.fillMaxWidth().clickable(onClick=agents).animateContentSize(),colors=CardDefaults.cardColors(containerColor=panel),shape=RoundedCornerShape(14.dp)){
    Column(Modifier.padding(16.dp)){Text(name,color=Color.White,style=MaterialTheme.typography.titleMedium);Text(desc,color=muted)}
   }
  }}
 }
}
@Composable private fun Integrations(token:String,back:()->Unit){
 val scope=rememberCoroutineScope();var query by remember{mutableStateOf("")};var status by remember{mutableStateOf<Map<String,Boolean>>(emptyMap())};var busy by remember{mutableStateOf<String?>(null)};var note by remember{mutableStateOf<String?>(null)}
 suspend fun refresh(){val r=ApiClient.request("GET","/v1/providers/status",token=token).optJSONObject("providers")?:JSONObject();status=services.associate{it.first to r.optBoolean(it.first)}}
 LaunchedEffect(token){try{refresh()}catch(e:Exception){note=e.message}}
 fun save(id:String,key:String){scope.launch{busy=id;try{ApiClient.request("POST","/v1/providers/keys",JSONObject().put("provider",id).put("apiKey",key),token);refresh();note="$id saved securely"}catch(e:Exception){note=e.message};busy=null}}
 fun delete(id:String){scope.launch{busy=id;try{ApiClient.request("DELETE","/v1/providers/keys/$id",token=token);refresh();note="$id removed"}catch(e:Exception){note=e.message};busy=null}}
 Column(Modifier.fillMaxSize()){
  PageHeader("API & INTEGRATIONS",back)
  Text("Search and connect the services your agents can use.",color=muted,style=MaterialTheme.typography.bodySmall)
  OutlinedTextField(query,{query=it},Modifier.fillMaxWidth(),label={Text("⌕ Search GitHub, Gemini, Cloudflare...")},singleLine=true)
  if(note!=null)Text(note!!,color=cyan,style=MaterialTheme.typography.bodySmall)
  LazyColumn(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(8.dp)){
   items(services.filter{it.first.contains(query,true)||it.second.contains(query,true)}){(id,name)->IntegrationCard(id,name,status[id]==true,busy==id,{save(id,it)},{delete(id)})}
  }
 }
}
@Composable private fun IntegrationCard(id:String,name:String,connected:Boolean,busy:Boolean,save:(String)->Unit,delete:()->Unit){
 var expanded by remember(id){mutableStateOf(false)};var secret by remember(id){mutableStateOf("")}
 Card(Modifier.fillMaxWidth().animateContentSize(),colors=CardDefaults.cardColors(containerColor=panel),shape=RoundedCornerShape(14.dp)){
  Column(Modifier.padding(13.dp)){
   Row(Modifier.fillMaxWidth().clickable{expanded=!expanded},horizontalArrangement=Arrangement.SpaceBetween){
    Column{Text(name,color=Color.White,style=MaterialTheme.typography.titleMedium);Text(if(connected)"● Connected" else "○ Not connected",color=if(connected)Color(0xFF65E6B3) else muted,style=MaterialTheme.typography.bodySmall)}
    Text(if(expanded)"−" else "+",color=cyan,fontSize=22.sp)
   }
   AnimatedVisibility(expanded){
    Column(verticalArrangement=Arrangement.spacedBy(7.dp)){
     OutlinedTextField(secret,{secret=it},Modifier.fillMaxWidth(),label={Text(if(connected)"New token to replace" else "API key / Access token")},visualTransformation=PasswordVisualTransformation(),singleLine=true)
     Button({save(secret);secret=""},Modifier.fillMaxWidth(),enabled=!busy&&secret.trim().length>=8){Text(if(connected)"UPDATE CREDENTIAL" else "SAVE CREDENTIAL")}
     if(connected)TextButton(delete,Modifier.fillMaxWidth(),enabled=!busy){Text("Remove connection")}
    }
   }
  }
 }
}
@Composable private fun Router(token:String,agent:Agent?,back:()->Unit){
 val scope=rememberCoroutineScope();var chosen by remember{mutableStateOf("openai")};var busy by remember{mutableStateOf(false)};var note by remember{mutableStateOf<String?>(null)}
 LaunchedEffect(token,agent?.id){try{val r=ApiClient.request("GET","/v1/router",token=token);val all=r.optJSONObject("agents");chosen=if(agent==null)r.optString("defaultProvider","openai") else all?.optString(agent.id)?.takeIf{it in listOf("openai","gemini","groq")}?:r.optString("defaultProvider","openai")}catch(e:Exception){note=e.message}}
 Column(Modifier.fillMaxSize()){
  PageHeader(if(agent==null)"ROUTER / WIFI" else "SELECT AGENT BRAIN",back)
  Text(if(agent==null)"Select the default AI brain for your agent network." else "Choose the brain for "+agent.name,color=muted)
  Spacer(Modifier.height(12.dp))
  brains.forEach{(id,label)->
   Card(Modifier.fillMaxWidth().padding(bottom=9.dp).clickable{chosen=id},colors=CardDefaults.cardColors(containerColor=if(chosen==id)Color(0xFF15334A) else panel),shape=RoundedCornerShape(14.dp)){
    Row(Modifier.fillMaxWidth().padding(16.dp),horizontalArrangement=Arrangement.SpaceBetween){Column{Text(label,color=Color.White,style=MaterialTheme.typography.titleLarge);Text(when(id){"openai"->"OpenAI models";"gemini"->"Google AI models";else->"Groq-hosted models"},color=muted)};Text(if(chosen==id)"✓ SELECTED" else "SELECT",color=cyan)}
   }
  }
  if(note!=null)Text(note!!,color=Color(0xFFFF8A80))
  Spacer(Modifier.weight(1f))
  Button({scope.launch{busy=true;try{ApiClient.request("POST","/v1/router",JSONObject().put("provider",chosen).put("agentId",agent?.id?:"*"),token);note="Saved. Selected brain: "+chosen}catch(e:Exception){note=e.message};busy=false}},Modifier.fillMaxWidth(),enabled=!busy){Text(if(busy)"SAVING..." else "SAVE ROUTER")}
  Text("Set up the matching API key in API Center first.",color=muted,style=MaterialTheme.typography.bodySmall)
 }
}
@Composable private fun AgentDirectory(agents:List<Agent>,back:()->Unit,open:(Agent)->Unit){
 var q by remember{mutableStateOf("")}
 Column(Modifier.fillMaxSize()){
  PageHeader("AGENT DIRECTORY",back)
  OutlinedTextField(q,{q=it},Modifier.fillMaxWidth(),label={Text("Search agents...")},singleLine=true)
  LazyColumn(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(8.dp)){
   items(agents.filter{it.name.contains(q,true)||it.group.contains(q,true)||it.id.contains(q,true)},key={it.id}){a->
    Card(Modifier.fillMaxWidth().clickable{open(a)},colors=CardDefaults.cardColors(containerColor=panel),shape=RoundedCornerShape(12.dp)){
     Row(Modifier.fillMaxWidth().padding(14.dp),horizontalArrangement=Arrangement.SpaceBetween){Column(Modifier.weight(1f)){Text(a.name,color=Color.White);Text(a.group.replace('_',' ').uppercase(),color=muted,style=MaterialTheme.typography.bodySmall)};Text("OPEN ›",color=cyan)}
    }
   }
  }
 }
}
@Composable private fun AgentProfile(agent:Agent,token:String,back:()->Unit){
 val scope=rememberCoroutineScope()
 var task by remember{mutableStateOf("")}
 var result by remember{mutableStateOf<String?>(null)}
 var model by remember{mutableStateOf<String?>(null)}
 var error by remember{mutableStateOf<String?>(null)}
 var running by remember{mutableStateOf(false)}
 var chosenBrain by remember{mutableStateOf("openai")}
 var savingBrain by remember{mutableStateOf(false)}
 LaunchedEffect(agent.id,token){
  try{
   val prefs=ApiClient.request("GET","/v1/router",token=token)
   val overrides=prefs.optJSONObject("agents")
   chosenBrain=overrides?.optString(agent.id)?.takeIf{it in listOf("openai","gemini","groq")}?:prefs.optString("defaultProvider","openai")
  }catch(_:Exception){}
 }
 Column(Modifier.fillMaxSize()){
  PageHeader(agent.name.uppercase(),back)
  Card(colors=CardDefaults.cardColors(containerColor=panel)){Column(Modifier.padding(14.dp),verticalArrangement=Arrangement.spacedBy(5.dp)){
   Text("AGENT PROFILE",color=cyan)
   Text(agent.name,color=Color.White,style=MaterialTheme.typography.headlineSmall)
   Text("ID: "+agent.id+"  •  "+agent.group,color=muted)
   Text("Center: "+agent.center,color=muted)
   Text(if(agent.approval)"External actions require your approval." else "Approval not required",color=Color(0xFF65E6B3))
  }}
  Spacer(Modifier.height(10.dp))
  Text("ASSIGNED AI BRAIN",color=cyan,style=MaterialTheme.typography.labelLarge)
  Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(6.dp)){
   listOf("openai" to "ChatGPT","gemini" to "Gemini","groq" to "Groq").forEach{(id,label)->
    FilterChip(selected=chosenBrain==id,onClick={chosenBrain=id},label={Text(label)},modifier=Modifier.weight(1f))
   }
  }
  OutlinedButton(onClick={scope.launch{
   savingBrain=true
   try{ApiClient.request("POST","/v1/router",JSONObject().put("provider",chosenBrain).put("agentId",agent.id),token);error=null}
   catch(e:Exception){error=e.message?: "Could not save AI brain"}
   finally{savingBrain=false}
  }},modifier=Modifier.fillMaxWidth(),enabled=!savingBrain){Text(if(savingBrain)"SAVING BRAIN..." else "SAVE AGENT BRAIN")}
  Spacer(Modifier.height(10.dp))
  Text("ASSIGN A REAL TASK",color=cyan,style=MaterialTheme.typography.labelLarge)
  Text("The selected AI provider will process this task. Add its API key first in API Center.",color=muted,style=MaterialTheme.typography.bodySmall)
  Spacer(Modifier.height(6.dp))
  OutlinedTextField(task,{task=it},Modifier.fillMaxWidth().weight(0.7f,false),label={Text("Describe the task for "+agent.name)},minLines=3,maxLines=6)
  Button({scope.launch{
   running=true;error=null;result=null;model=null
   try{
    val response=ApiClient.request("POST","/v1/agents/"+agent.id+"/run",JSONObject().put("prompt",task),token)
    result=response.optString("result")
    model=response.optString("provider")+" • "+response.optString("model")
   }catch(e:Exception){error=e.message?: "Agent could not run"}
   finally{running=false}
  }},Modifier.fillMaxWidth(),enabled=!running&&task.isNotBlank()){
   if(running)CircularProgressIndicator(Modifier.size(18.dp),strokeWidth=2.dp) else Text("▶ RUN AGENT")
  }
  if(error!=null)Text(error!!,color=Color(0xFFFF8A80),style=MaterialTheme.typography.bodySmall)
  if(model!=null)Text("Completed by "+model,color=Color(0xFF65E6B3),style=MaterialTheme.typography.labelMedium)
  if(result!=null)Card(Modifier.fillMaxWidth().weight(1f),colors=CardDefaults.cardColors(containerColor=panel)){
   Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(14.dp)){
    Text("AGENT RESULT",color=cyan,style=MaterialTheme.typography.labelLarge)
    Spacer(Modifier.height(8.dp))
    Text(result!!,color=Color.White,style=MaterialTheme.typography.bodyMedium)
   }
  }
 }
}
@Composable private fun PageHeader(title:String,back:()->Unit){
 Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween){TextButton(back){Text("← BACK")};Text(title,color=cyan,style=MaterialTheme.typography.labelLarge,modifier=Modifier.padding(top=13.dp))}
 Spacer(Modifier.height(7.dp))
}
