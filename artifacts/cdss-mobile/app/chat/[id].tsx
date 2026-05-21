import React, { useState, useRef, useCallback, useEffect } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  ActivityIndicator,
  Alert,
  Platform,
  KeyboardAvoidingView,
  Image,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useAudioRecorder, AudioModule, RecordingPresets } from "expo-audio";
import * as FileSystem from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetChatMessages,
  useSendChatMessage,
  useTranscribeChatAudio,
  useSendChatImageMessage,
  getGetChatMessagesQueryKey,
  type ChatMessage,
} from "@workspace/api-client-react";
import { useColors } from "@/hooks/useColors";
import { AnalysisCard } from "@/components/AnalysisCard";
import { WaveformVisualizer } from "@/components/WaveformVisualizer";
import { useWebAudioRecorder } from "@/hooks/useWebAudioRecorder";
import { useWebSpeechRecognition } from "@/hooks/useWebSpeechRecognition";

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const sessionId = parseInt(id ?? "0");
  const colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const flatListRef = useRef<FlatList>(null);

  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [selectedImage, setSelectedImage] = useState<{ uri: string; base64: string; mimeType: string } | null>(null);
  const [isAnalyzingImage, setIsAnalyzingImage] = useState(false);
  const durationRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const webRecorder = useWebAudioRecorder();
  const webSpeech = useWebSpeechRecognition();

  const { data: messages, isLoading } = useGetChatMessages(sessionId);
  const sendMessage = useSendChatMessage();
  const transcribeAudio = useTranscribeChatAudio();
  const sendImageMessage = useSendChatImageMessage();

  useEffect(() => {
    if (isRecording) {
      setRecordingDuration(0);
      durationRef.current = setInterval(() => setRecordingDuration((d) => d + 1), 1000);
    } else {
      if (durationRef.current) { clearInterval(durationRef.current); durationRef.current = null; }
    }
    return () => { if (durationRef.current) clearInterval(durationRef.current); };
  }, [isRecording]);

  const handleSend = useCallback(async () => {
    const text = input.trim();
    if (!text || isSending) return;
    setInput("");
    setIsSending(true);
    if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await sendMessage.mutateAsync({ id: sessionId, data: { content: text } });
      await queryClient.invalidateQueries({ queryKey: getGetChatMessagesQueryKey(sessionId) });
    } catch {
      Alert.alert("خطأ", "تعذّر إرسال الرسالة. حاول مجدداً.");
      setInput(text);
    } finally {
      setIsSending(false);
    }
  }, [input, isSending, sessionId, sendMessage, queryClient]);

  const handlePickImage = useCallback(async () => {
    try {
      if (Platform.OS !== "web") {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== "granted") {
          Alert.alert("إذن مرفوض", "يلزم الوصول إلى معرض الصور.");
          return;
        }
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: "images",
        quality: 0.85,
        base64: true,
        allowsEditing: false,
      });

      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0];
        const base64 = asset.base64;
        if (!base64) {
          Alert.alert("خطأ", "تعذّر قراءة الصورة.");
          return;
        }
        const mimeType = asset.mimeType ?? "image/jpeg";
        setSelectedImage({ uri: asset.uri, base64, mimeType });
        if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
    } catch {
      Alert.alert("خطأ", "تعذّر فتح معرض الصور.");
    }
  }, []);

  const handleCameraCapture = useCallback(async () => {
    try {
      if (Platform.OS !== "web") {
        const { status } = await ImagePicker.requestCameraPermissionsAsync();
        if (status !== "granted") {
          Alert.alert("إذن مرفوض", "يلزم الوصول إلى الكاميرا.");
          return;
        }
      }

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: "images",
        quality: 0.85,
        base64: true,
      });

      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0];
        const base64 = asset.base64;
        if (!base64) {
          Alert.alert("خطأ", "تعذّر قراءة الصورة.");
          return;
        }
        setSelectedImage({ uri: asset.uri, base64, mimeType: "image/jpeg" });
        if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
    } catch {
      Alert.alert("خطأ", "تعذّر فتح الكاميرا.");
    }
  }, []);

  const showImageOptions = useCallback(() => {
    if (Platform.OS === "web") {
      handlePickImage();
      return;
    }
    Alert.alert("رفع صورة طبية", "اختر مصدر الصورة", [
      { text: "الكاميرا", onPress: handleCameraCapture },
      { text: "معرض الصور", onPress: handlePickImage },
      { text: "إلغاء", style: "cancel" },
    ]);
  }, [handlePickImage, handleCameraCapture]);

  const handleSendImage = useCallback(async () => {
    if (!selectedImage || isAnalyzingImage) return;
    setIsAnalyzingImage(true);
    if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const imageToSend = selectedImage;
    setSelectedImage(null);
    try {
      await sendImageMessage.mutateAsync({
        id: sessionId,
        data: {
          imageBase64: imageToSend.base64,
          mimeType: imageToSend.mimeType,
          content: input.trim() || undefined,
        },
      });
      setInput("");
      await queryClient.invalidateQueries({ queryKey: getGetChatMessagesQueryKey(sessionId) });
      if (Platform.OS !== "web") Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      Alert.alert("خطأ", "تعذّر تحليل الصورة. حاول مجدداً.");
      setSelectedImage(imageToSend);
    } finally {
      setIsAnalyzingImage(false);
    }
  }, [selectedImage, isAnalyzingImage, sessionId, sendImageMessage, input, queryClient]);

  const startRecording = useCallback(async () => {
    try {
      if (Platform.OS === "web") {
        // Use Web Speech API for instant, zero-latency transcription
        if (webSpeech.isSupported) {
          const ok = webSpeech.start((text) => {
            setInput((prev) => (prev ? `${prev} ${text}` : text));
          });
          if (ok) {
            setIsRecording(true);
          } else {
            Alert.alert("غير مدعوم", "المتصفح لا يدعم التعرف على الصوت.");
          }
        } else {
          // Fallback: MediaRecorder + Whisper
          if (!navigator?.mediaDevices?.getUserMedia) {
            Alert.alert("غير مدعوم", "المتصفح لا يدعم التسجيل الصوتي.");
            return;
          }
          const ok = await webRecorder.start();
          if (!ok) {
            Alert.alert("إذن مرفوض", "يلزم الوصول للميكروفون.");
            return;
          }
          setIsRecording(true);
        }
      } else {
        const { granted } = await AudioModule.requestRecordingPermissionsAsync();
        if (!granted) {
          Alert.alert("إذن مرفوض", "يلزم الوصول للميكروفون.");
          return;
        }
        await AudioModule.setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        audioRecorder.record();
        setIsRecording(true);
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      }
    } catch {
      Alert.alert("خطأ في التسجيل", "تعذّر بدء التسجيل.");
    }
  }, [audioRecorder, webRecorder, webSpeech]);

  const stopRecording = useCallback(async () => {
    try {
      setIsRecording(false);

      if (Platform.OS === "web") {
        if (webSpeech.isSupported) {
          // Web Speech API: stop triggers onend which calls our callback
          webSpeech.stop();
          return;
        }
        // Fallback: MediaRecorder + Whisper
        setIsTranscribing(true);
        const result = await webRecorder.stop();
        if (!result?.base64) { setIsTranscribing(false); return; }
        const transcription = await transcribeAudio.mutateAsync({
          data: { audioBase64: result.base64, mimeType: result.mimeType },
        });
        if (transcription?.text) {
          setInput((prev) => (prev ? `${prev} ${transcription.text}` : transcription.text));
        }
        setIsTranscribing(false);
      } else {
        setIsTranscribing(true);
        await audioRecorder.stop();
        const uri = audioRecorder.uri;
        if (!uri) { setIsTranscribing(false); return; }
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        const base64 = await FileSystem.readAsStringAsync(uri, { encoding: "base64" });
        const transcription = await transcribeAudio.mutateAsync({ data: { audioBase64: base64, mimeType: "audio/m4a" } });
        if (transcription?.text) {
          setInput((prev) => (prev ? `${prev} ${transcription.text}` : transcription.text));
        }
        setIsTranscribing(false);
      }
    } catch {
      Alert.alert("خطأ", "تعذّر تحويل الصوت إلى نص.");
      setIsTranscribing(false);
    }
  }, [audioRecorder, webRecorder, transcribeAudio, webSpeech]);

  const cancelRecording = useCallback(async () => {
    if (Platform.OS === "web") {
      if (webSpeech.isSupported) {
        webSpeech.cancel();
      } else {
        webRecorder.cancel();
      }
    } else {
      await audioRecorder.stop().catch(() => {});
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    setIsRecording(false);
  }, [audioRecorder, webRecorder, webSpeech]);

  useEffect(() => {
    if (messages && messages.length > 0) {
      setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 100);
    }
  }, [messages]);

  const renderMessage = useCallback(({ item }: { item: ChatMessage }) => {
    const isUser = item.role === "user";
    const analysisData = item.analysisData as Record<string, unknown> | null;
    const isAnalysis = analysisData?.type === "analysis";
    const isImageMsg = analysisData?.type === "image";
    const isEmergency = !!(analysisData?.isEmergency);

    if (!isUser && isAnalysis && analysisData) {
      return (
        <View style={styles.aiBubbleWrap}>
          <View style={[styles.aiBubble, { backgroundColor: colors.card, borderColor: isEmergency ? colors.emergency : colors.border }]}>
            {isEmergency && (
              <View style={[styles.emergencyBanner, { backgroundColor: colors.emergency }]}>
                <Feather name="alert-triangle" size={14} color="#fff" />
                <Text style={styles.emergencyText}>حالة طارئة</Text>
                <Text style={styles.emergencyReason} numberOfLines={2}>{analysisData.emergencyReason as string}</Text>
              </View>
            )}
            <Text style={[styles.summaryText, { color: colors.foreground }]}>{item.content}</Text>
            <AnalysisCard data={analysisData} colors={colors} />
            <Text style={[styles.timestamp, { color: colors.mutedForeground }]}>
              {new Date(item.createdAt).toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit" })}
            </Text>
          </View>
        </View>
      );
    }

    if (!isUser && analysisData?.type === "question") {
      const followUp = analysisData.followUp as string[] | undefined;
      return (
        <View style={styles.aiBubbleWrap}>
          <View style={[styles.aiBubble, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.aiText, { color: colors.foreground }]}>{item.content}</Text>
            {followUp && followUp.length > 0 && (
              <View style={styles.questionsWrap}>
                {followUp.map((q, i) => (
                  <TouchableOpacity key={i} style={[styles.questionChip, { backgroundColor: colors.primary + "12", borderColor: colors.primary + "30" }]} onPress={() => setInput(q)} activeOpacity={0.7}>
                    <Text style={[styles.questionText, { color: colors.primary }]}>{q}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
            <Text style={[styles.timestamp, { color: colors.mutedForeground }]}>
              {new Date(item.createdAt).toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit" })}
            </Text>
          </View>
        </View>
      );
    }

    if (isUser && isImageMsg) {
      const imgBase64 = analysisData?.imageBase64 as string | undefined;
      const imgMime = analysisData?.mimeType as string ?? "image/jpeg";
      const userText = analysisData?.userText as string | undefined;
      return (
        <View style={styles.userBubbleWrap}>
          <View style={[styles.userBubble, { backgroundColor: colors.primary }]}>
            {imgBase64 && (
              <Image
                source={{ uri: `data:${imgMime};base64,${imgBase64}` }}
                style={styles.msgImage}
                resizeMode="cover"
              />
            )}
            {userText ? (
              <Text style={styles.userText}>{userText}</Text>
            ) : (
              <View style={styles.imageTagRow}>
                <Feather name="image" size={13} color="rgba(255,255,255,0.8)" />
                <Text style={styles.imageTagText}>صورة طبية</Text>
              </View>
            )}
            <Text style={[styles.timestamp, { color: "rgba(255,255,255,0.6)" }]}>
              {new Date(item.createdAt).toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit" })}
            </Text>
          </View>
        </View>
      );
    }

    if (isUser) {
      return (
        <View style={styles.userBubbleWrap}>
          <View style={[styles.userBubble, { backgroundColor: colors.primary }]}>
            <Text style={styles.userText}>{item.content}</Text>
            <Text style={[styles.timestamp, { color: "rgba(255,255,255,0.6)" }]}>
              {new Date(item.createdAt).toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit" })}
            </Text>
          </View>
        </View>
      );
    }

    return (
      <View style={styles.aiBubbleWrap}>
        <View style={[styles.aiBubble, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.aiText, { color: colors.foreground }]}>{item.content}</Text>
          <Text style={[styles.timestamp, { color: colors.mutedForeground }]}>
            {new Date(item.createdAt).toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit" })}
          </Text>
        </View>
      </View>
    );
  }, [colors]);

  const showWaveform = isRecording || isTranscribing;
  const isBusy = isSending || isAnalyzingImage;

  return (
    <KeyboardAvoidingView style={[styles.container, { backgroundColor: colors.background }]} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      {/* Header */}
      <View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border, paddingTop: insets.top + 8 }]}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Feather name="arrow-right" size={22} color={colors.primary} />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <View style={[styles.headerDot, { backgroundColor: colors.success }]} />
          <Text style={[styles.headerTitle, { color: colors.foreground }]}>المساعد الطبي</Text>
        </View>
        <View style={{ width: 36 }} />
      </View>

      {/* Messages */}
      {isLoading ? (
        <View style={styles.center}><ActivityIndicator color={colors.primary} size="large" /></View>
      ) : (
        <FlatList
          ref={flatListRef}
          data={messages ?? []}
          keyExtractor={(item) => String(item.id)}
          renderItem={renderMessage}
          contentContainerStyle={[styles.messagesList, { paddingBottom: insets.bottom + 90 }]}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={
            <View style={[styles.welcomeBanner, { backgroundColor: colors.primary + "10", borderColor: colors.primary + "20" }]}>
              <Text style={[styles.welcomeTitle, { color: colors.primary }]}>مرحباً بك في المساعد الطبي</Text>
              <Text style={[styles.welcomeText, { color: colors.mutedForeground }]}>صِف الأعراض أو أرسل صورة طبية وسيقدم لك تشخيصات محتملة، فحوصات مقترحة، وخيارات علاجية.</Text>
              <View style={[styles.warningRow, { borderTopColor: colors.border }]}>
                <Feather name="shield" size={12} color={colors.warning} />
                <Text style={[styles.warningText, { color: colors.warning }]}>هذا النظام للمساعدة فقط وليس بديلاً عن الطبيب</Text>
              </View>
            </View>
          }
          ListFooterComponent={isBusy ? (
            <View style={styles.typingWrap}>
              <View style={[styles.typingBubble, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <ActivityIndicator color={colors.accent} size="small" />
                <Text style={[styles.typingText, { color: colors.mutedForeground }]}>
                  {isAnalyzingImage ? "يحلل الصورة..." : "يحلل المساعد..."}
                </Text>
              </View>
            </View>
          ) : null}
        />
      )}

      {/* Selected Image Preview */}
      {selectedImage && (
        <View style={[styles.imagePreviewBar, { backgroundColor: colors.card, borderTopColor: colors.border }]}>
          <View style={styles.imagePreviewContent}>
            <Image source={{ uri: selectedImage.uri }} style={styles.imagePreview} resizeMode="cover" />
            <View style={styles.imagePreviewInfo}>
              <View style={[styles.imageReadyBadge, { backgroundColor: colors.accent + "20" }]}>
                <Feather name="image" size={12} color={colors.accent} />
                <Text style={[styles.imageReadyText, { color: colors.accent }]}>صورة جاهزة للتحليل</Text>
              </View>
              <Text style={[styles.imagePreviewHint, { color: colors.mutedForeground }]}>
                أضف ملاحظة اختيارية ثم اضغط إرسال
              </Text>
            </View>
          </View>
          <TouchableOpacity onPress={() => setSelectedImage(null)} style={styles.removeImageBtn}>
            <Feather name="x" size={16} color={colors.mutedForeground} />
          </TouchableOpacity>
        </View>
      )}

      {/* Input Bar */}
      <View style={[styles.inputBar, { backgroundColor: colors.card, borderTopColor: colors.border, paddingBottom: insets.bottom + 8 }, showWaveform && styles.inputBarRecording]}>
        {showWaveform ? (
          <>
            {isRecording && (
              <TouchableOpacity style={[styles.iconBtn, { borderColor: colors.border }]} onPress={cancelRecording}>
                <Feather name="x" size={18} color={colors.mutedForeground} />
              </TouchableOpacity>
            )}
            <View style={[styles.waveformWrap, { backgroundColor: colors.secondary, borderColor: isRecording ? colors.emergency + "70" : colors.border }]}>
              {Platform.OS === "web" && webSpeech.isSupported && isRecording ? (
                <View style={styles.interimWrap}>
                  <View style={[styles.listeningDot, { backgroundColor: colors.emergency }]} />
                  <Text style={[styles.interimText, { color: webSpeech.interimText ? colors.foreground : colors.mutedForeground }]} numberOfLines={2}>
                    {webSpeech.interimText || "تحدث الآن..."}
                  </Text>
                </View>
              ) : (
                <WaveformVisualizer
                  isRecording={isRecording}
                  isTranscribing={isTranscribing}
                  duration={recordingDuration}
                  color={colors.emergency}
                  transcribingColor={colors.accent}
                  analyserRef={webRecorder.analyserRef}
                />
              )}
            </View>
            {isRecording && (
              <TouchableOpacity style={[styles.iconBtn, { backgroundColor: colors.emergency, borderColor: "transparent" }]} onPress={stopRecording}>
                <Feather name="square" size={16} color="#fff" />
              </TouchableOpacity>
            )}
          </>
        ) : (
          <>
            <TouchableOpacity
              style={[styles.iconBtn, { backgroundColor: colors.secondary, borderColor: colors.border }]}
              onPress={startRecording}
              disabled={isBusy}
            >
              <Feather name="mic" size={18} color={colors.foreground} />
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.iconBtn, { backgroundColor: selectedImage ? colors.accent + "20" : colors.secondary, borderColor: selectedImage ? colors.accent : colors.border }]}
              onPress={showImageOptions}
              disabled={isBusy}
            >
              <Feather name="image" size={18} color={selectedImage ? colors.accent : colors.foreground} />
            </TouchableOpacity>

            <TextInput
              style={[styles.textInput, { backgroundColor: colors.secondary, color: colors.foreground, borderColor: colors.border }]}
              placeholder={selectedImage ? "أضف ملاحظة للصورة..." : "صِف الأعراض..."}
              placeholderTextColor={colors.mutedForeground}
              value={input}
              onChangeText={setInput}
              multiline
              maxLength={2000}
              textAlign="right"
              returnKeyType="send"
              onSubmitEditing={selectedImage ? handleSendImage : handleSend}
            />

            {selectedImage ? (
              <TouchableOpacity
                style={[styles.iconBtn, { backgroundColor: isAnalyzingImage ? colors.muted : colors.accent, borderColor: "transparent" }]}
                onPress={handleSendImage}
                disabled={isAnalyzingImage}
              >
                {isAnalyzingImage
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <Feather name="send" size={18} color="#fff" />
                }
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.iconBtn, { backgroundColor: input.trim() && !isBusy ? colors.accent : colors.muted, borderColor: "transparent" }]}
                onPress={handleSend}
                disabled={!input.trim() || isBusy}
              >
                <Feather name="send" size={18} color={input.trim() && !isBusy ? "#fff" : colors.mutedForeground} />
              </TouchableOpacity>
            )}
          </>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1 },
  backBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  headerCenter: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  headerDot: { width: 8, height: 8, borderRadius: 4 },
  headerTitle: { fontSize: 16, fontWeight: "700" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  messagesList: { padding: 16, gap: 12 },
  welcomeBanner: { borderRadius: 14, padding: 16, borderWidth: 1, marginBottom: 8, gap: 6 },
  welcomeTitle: { fontSize: 15, fontWeight: "700" },
  welcomeText: { fontSize: 13, lineHeight: 20 },
  warningRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 10, borderTopWidth: 1, marginTop: 4 },
  warningText: { fontSize: 11, fontWeight: "500", flex: 1 },
  userBubbleWrap: { flexDirection: "row" },
  userBubble: { marginLeft: "auto", maxWidth: "80%", padding: 12, borderRadius: 18, borderBottomRightRadius: 4, gap: 6 },
  userText: { color: "#fff", fontSize: 15, lineHeight: 22, textAlign: "right" },
  aiBubbleWrap: { flexDirection: "row" },
  aiBubble: { marginRight: "auto", maxWidth: "92%", padding: 14, borderRadius: 18, borderBottomLeftRadius: 4, borderWidth: 1, gap: 8 },
  aiText: { fontSize: 15, lineHeight: 23 },
  summaryText: { fontSize: 14, lineHeight: 22, fontWeight: "500" },
  emergencyBanner: { flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 10, borderRadius: 10, flexWrap: "wrap" },
  emergencyText: { color: "#fff", fontWeight: "700", fontSize: 13 },
  emergencyReason: { color: "#fff", fontSize: 12, flex: 1 },
  questionsWrap: { gap: 6 },
  questionChip: { padding: 10, borderRadius: 10, borderWidth: 1 },
  questionText: { fontSize: 13, fontWeight: "500" },
  timestamp: { fontSize: 11, alignSelf: "flex-end" },
  typingWrap: { flexDirection: "row", paddingHorizontal: 4 },
  typingBubble: { flexDirection: "row", alignItems: "center", gap: 8, padding: 12, borderRadius: 14, borderWidth: 1 },
  typingText: { fontSize: 13 },
  msgImage: { width: "100%", height: 180, borderRadius: 10 },
  imageTagRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  imageTagText: { color: "rgba(255,255,255,0.8)", fontSize: 13 },
  imagePreviewBar: { borderTopWidth: 1, paddingHorizontal: 12, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 10 },
  imagePreviewContent: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  imagePreview: { width: 56, height: 56, borderRadius: 10 },
  imagePreviewInfo: { flex: 1, gap: 4 },
  imageReadyBadge: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, alignSelf: "flex-start" },
  imageReadyText: { fontSize: 12, fontWeight: "600" },
  imagePreviewHint: { fontSize: 11 },
  removeImageBtn: { width: 28, height: 28, alignItems: "center", justifyContent: "center" },
  inputBar: { flexDirection: "row", alignItems: "flex-end", gap: 8, paddingHorizontal: 12, paddingTop: 10, borderTopWidth: 1 },
  inputBarRecording: { alignItems: "center", paddingVertical: 10 },
  iconBtn: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center", borderWidth: 1 },
  waveformWrap: { flex: 1, borderRadius: 14, borderWidth: 1.5, paddingHorizontal: 8, paddingVertical: 4, minHeight: 52, justifyContent: "center" },
  interimWrap: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4 },
  listeningDot: { width: 8, height: 8, borderRadius: 4 },
  interimText: { flex: 1, fontSize: 14, textAlign: "right" },
  textInput: { flex: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15, maxHeight: 120, borderWidth: 1 },
});
