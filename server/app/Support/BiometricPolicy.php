<?php

namespace App\Support;

use App\Models\BiometricConsent;
use App\Models\User;
use Illuminate\Http\Request;
use Laravel\Sanctum\PersonalAccessToken;

/**
 * The text a candidate agrees to before any biometric processing, and the proof that they did.
 * Bump VERSION when the text changes materially: the consent is tied to a login, so everyone agrees again anyway.
 */
final class BiometricPolicy
{
    public const VERSION = '2026-12';

    public static function sections(?string $locale = 'vi'): array
    {
        $locale = strtolower((string) $locale);
        if ($locale === 'en') {
            return self::sectionsEn();
        }

        return self::sectionsVi();
    }

    public static function sectionsVi(): array
    {
        return [
            ['title' => 'Dữ liệu được xử lý', 'body' => 'Ảnh khuôn mặt tham chiếu bạn đăng ký, hình ảnh từ camera và camera phụ (điện thoại) trong lúc thi, ảnh chụp màn hình và đặc trưng khuôn mặt (vector số) dùng để so khớp. Ở bước kiểm tra người thật, màn hình nháy vài màu và hệ thống đo sự thay đổi màu trên khuôn mặt; số đo này không được lưu dưới dạng ảnh. Hệ thống cũng ghi lại thông tin thiết bị: hệ điều hành, tên máy, mức dùng CPU/RAM, địa chỉ IP và mã nhận dạng thiết bị đã băm.'],
            ['title' => 'Âm thanh', 'body' => 'Khi kỳ thi bật micro, tiếng nói được nhận biết ngay trên máy của bạn. Nếu kỳ thi bật thêm "Ghi âm micro cùng video", âm thanh từ micro được ghi cùng video phiên thi để giám thị nghe lại; phòng chờ báo rõ điều này trước khi bạn bắt đầu.'],
            ['title' => 'Dữ liệu hành vi khi làm bài', 'body' => 'Số lần gõ phím và nhịp gõ (khoảng cách thời gian giữa các phím, không ghi nội dung phím để phân tích), số lần nhấp chuột và dán, thời gian rời cửa sổ thi, mức độ nhìn vào màn hình và số người trong khung hình, tổng hợp theo từng phút. Dữ liệu này dùng để giám thị xem lại diễn biến bài thi và để phát hiện hành vi bất thường.'],
            ['title' => 'Mục đích', 'body' => 'Xác minh danh tính thí sinh và phát hiện gian lận trong kỳ thi bạn tham gia. Dữ liệu hành vi theo phút, sau khi thay tên và mã thí sinh bằng mã ẩn danh, có thể được dùng để cải thiện độ chính xác của việc phát hiện bất thường; bản ẩn danh không chứa tên, email, mã số, hình ảnh, âm thanh hay nội dung bài làm. Không dùng để quảng cáo, không bán hay chia sẻ cho bên thứ ba ngoài đơn vị tổ chức thi và nhà cung cấp hạ tầng lưu trữ của họ.'],
            ['title' => 'Ai được xem', 'body' => 'Giảng viên, giám thị và quản trị viên của tổ chức tổ chức kỳ thi, theo quy chế thi của tổ chức đó.'],
            ['title' => 'Thời gian lưu giữ', 'body' => 'Bản ghi và ảnh minh chứng được lưu theo thời hạn mà tổ chức cấu hình, sau đó bị xoá. Ảnh khuôn mặt tham chiếu được giữ đến khi bạn hoặc tổ chức yêu cầu xoá.'],
            ['title' => 'Quyền của bạn', 'body' => 'Bạn có thể xem dữ liệu của mình, yêu cầu thay ảnh khuôn mặt (giảng viên sẽ duyệt) hoặc yêu cầu xoá bằng cách liên hệ đơn vị tổ chức thi. Nếu không đồng ý, bạn không thể tham gia kỳ thi có giám sát bằng khuôn mặt.'],
            ['title' => 'Xác nhận mỗi lần đăng nhập', 'body' => 'Do tính chất nhạy cảm của dữ liệu sinh trắc học, bạn được hỏi lại sự đồng ý ở mỗi lần đăng nhập. Mỗi lần đồng ý đều được ghi lại cùng thời điểm, địa chỉ IP và phiên bản chính sách.'],
        ];
    }

    public static function sectionsEn(): array
    {
        return [
            ['title' => 'Processed Data', 'body' => 'Your registered reference face photo, video from the webcam and the secondary phone camera during exams, screen captures, and facial feature embeddings (numerical vectors) used for verification. During the presence check the screen flashes a few colours and the change of colour on your face is measured; that measurement is not stored as a picture. The system also logs device information: operating system, computer name, CPU/RAM usage, IP address and a hashed machine identifier.'],
            ['title' => 'Sound', 'body' => 'When an exam turns on the microphone, speech is recognised on your own computer. If the exam also turns on "Record the microphone with the video", the microphone sound is recorded with the exam video so proctors can listen back; the lobby tells you so before you start.'],
            ['title' => 'Behaviour While Answering', 'body' => 'Number of key presses and typing rhythm (the time between key presses; the keys themselves are not analysed), clicks and pastes, time spent outside the exam window, how much you look at the screen and how many people are in the picture, summarised per minute. Proctors use it to review the course of an attempt, and it helps to notice unusual behaviour.'],
            ['title' => 'Purpose of Processing', 'body' => 'To verify candidate identity and detect cheating in the exams you take. The per-minute behaviour data, once your name and student code are replaced by an anonymous code, may be used to make the detection of unusual behaviour more accurate; that anonymous copy holds no name, email, code, picture, sound or answer. Never used for advertising, nor sold or shared with any third party outside the exam-hosting institution and its storage infrastructure providers.'],
            ['title' => 'Access & Authorized Viewers', 'body' => 'Instructors, invigilators, and authorized institution administrators in accordance with the institution’s official academic examination regulations.'],
            ['title' => 'Retention Period', 'body' => 'Audit logs and evidence media are retained according to the retention window configured by the institution, after which they are permanently purged. Your reference face portrait is stored until you or the institution requests deletion.'],
            ['title' => 'Your Rights', 'body' => 'You may inspect your stored data, request an update to your reference face photo (subject to instructor review), or request deletion by contacting your institution. If consent is declined, you cannot participate in exams requiring facial proctoring.'],
            ['title' => 'Consent Required at Each Login', 'body' => 'Given the sensitive nature of biometric data, your explicit consent is requested at each login session. Each recorded consent includes the precise timestamp, IP address, and policy version.'],
        ];
    }

    /** The consent given with the token of this request (a real bearer token), or null. */
    public static function forRequest(Request $request): ?BiometricConsent
    {
        $user = $request->user();
        if (!$user) {
            return null;
        }
        $token = $user->currentAccessToken();
        if (!$token instanceof PersonalAccessToken) {
            return null;
        }

        return BiometricConsent::where('user_id', $user->id)->where('token_id', $token->id)->where('policy_version', self::VERSION)->latest('id')->first();
    }

    public static function record(Request $request, User $user, string $source = 'login'): BiometricConsent
    {
        $token = $user->currentAccessToken();

        return BiometricConsent::create([
            'user_id' => $user->id,
            'token_id' => $token instanceof PersonalAccessToken ? $token->id : null,
            'policy_version' => self::VERSION,
            'source' => $source,
            'ip' => $request->ip(),
            'user_agent' => mb_substr((string) $request->userAgent(), 0, 255),
            'accepted_at' => now(),
        ]);
    }
}
