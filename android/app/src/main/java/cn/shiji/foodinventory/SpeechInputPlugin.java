package cn.shiji.foodinventory;

import android.Manifest;
import android.content.Intent;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;

@CapacitorPlugin(name="ShijiSpeech", permissions={@Permission(alias="microphone", strings={Manifest.permission.RECORD_AUDIO})})
public class SpeechInputPlugin extends Plugin {
    private SpeechRecognizer recognizer;
    private PluginCall pending;
    private String sessionId;

    @PluginMethod public void available(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            JSObject result=new JSObject();
            result.put("available", SpeechRecognizer.isRecognitionAvailable(getContext()));
            call.resolve(result);
        });
    }
    @PluginMethod public void start(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if(pending!=null){call.reject("已有语音任务", "recognizer-busy");return;}
            if(!SpeechRecognizer.isRecognitionAvailable(getContext())){call.reject("未安装系统语音服务", "service-not-allowed");return;}
            String id=call.getString("sessionId", "");
            if(!id.matches("[a-fA-F0-9-]{36}")){call.reject("无效语音会话", "unknown");return;}
            pending=call;sessionId=id;
            if(getPermissionState("microphone")!=PermissionState.GRANTED)requestPermissionForAlias("microphone",call,"microphonePermission");
            else listen(call);
        });
    }
    @PermissionCallback private void microphonePermission(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if(pending!=call)return; // A cancelled permission prompt must not start recording later.
            if(getPermissionState("microphone")!=PermissionState.GRANTED)fail("not-allowed");
            else listen(call);
        });
    }
    private void state(String phase) {
        JSObject event=new JSObject();event.put("sessionId",sessionId);event.put("phase",phase);
        notifyListeners("speechState",event);
    }
    private void listen(PluginCall call) {
        try {
            final SpeechRecognizer current=SpeechRecognizer.createSpeechRecognizer(getContext());recognizer=current;
            current.setRecognitionListener(new RecognitionListener(){
                private boolean valid(){return pending==call && recognizer==current;}
                @Override public void onReadyForSpeech(Bundle b){if(valid())state("listening");}
                @Override public void onBeginningOfSpeech(){}
                @Override public void onRmsChanged(float rms){}
                @Override public void onBufferReceived(byte[] buffer){} // Never retain or send buffers.
                @Override public void onEndOfSpeech(){if(valid())state("processing");}
                @Override public void onError(int error){if(!valid())return;String code;
                    switch(error){
                        case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:code="not-allowed";break;
                        case SpeechRecognizer.ERROR_NETWORK:case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:case SpeechRecognizer.ERROR_SERVER:code="network";break;
                        case SpeechRecognizer.ERROR_NO_MATCH:case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:code="no-speech";break;
                        case SpeechRecognizer.ERROR_AUDIO:code="audio-capture";break;
                        case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:code="recognizer-busy";break;
                        case SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED:case SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE:code="language-not-supported";break;
                        default:code="unknown";
                    }fail(code);
                }
                @Override public void onResults(Bundle results){if(!valid())return;
                    ArrayList<String> matches=results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    String text=matches==null||matches.isEmpty()?"":matches.get(0).trim();
                    if(text.isEmpty()){fail("no-speech");return;}
                    PluginCall resultCall=pending;pending=null;destroyRecognizer();sessionId=null;
                    JSObject result=new JSObject();result.put("text",text);resultCall.resolve(result);
                }
                @Override public void onPartialResults(Bundle b){}
                @Override public void onEvent(int type,Bundle b){}
            });
            Intent intent=new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE,"zh-CN");intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS,1);
            current.startListening(intent);
        } catch(SecurityException error){fail("not-allowed");} catch(Exception error){fail("audio-capture");}
    }
    private void destroyRecognizer(){SpeechRecognizer previous=recognizer;recognizer=null;if(previous!=null){previous.cancel();previous.destroy();}}
    private void fail(String code){PluginCall call=pending;pending=null;sessionId=null;destroyRecognizer();if(call!=null)call.reject("系统语音输入未完成",code);}
    @PluginMethod public void stop(PluginCall call){getActivity().runOnUiThread(() -> {
        if(sessionId!=null && sessionId.equals(call.getString("sessionId")))fail("aborted");call.resolve();
    });}
    @Override protected void handleOnPause(){if(recognizer!=null)fail("aborted");}
    @Override protected void handleOnDestroy(){fail("aborted");}
}
