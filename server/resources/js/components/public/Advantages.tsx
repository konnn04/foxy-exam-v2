import { useState } from 'react';
import { BrainCircuit, CloudOff, Code2, Cpu, FileSearch, ListChecks, RadioTower, ScanEye, Smartphone, type LucideIcon } from 'lucide-react';
import { SectionHead } from '@/components/public/blocks';
import { useSite } from '@/hooks/use-site';

type L = { vi: string; en: string };

interface Advantage {
  icon: LucideIcon;
  tech: string;
  title: L;
  desc: L;
}

const ADVANTAGES: Advantage[] = [
  {
    icon: Cpu,
    tech: 'Rust · Tauri',
    title: { vi: 'App thi viết bằng Rust: nhanh, nhẹ, khó qua mặt', en: 'Exam app written in Rust: fast, light, hard to fool' },
    desc: {
      vi: 'Không đóng gói cả trình duyệt như Electron nên bộ cài nhỏ, mở nhanh và ít tốn RAM trên laptop sinh viên. Bàn phím, cửa sổ, tiến trình, màn hình và thiết bị USB được theo dõi ngay ở tầng hệ điều hành, phần mềm cấm bị đóng ngay khi vừa mở.',
      en: 'No bundled browser like Electron, so the installer is small, starts fast and uses little RAM on student laptops. Keyboard, windows, processes, displays and USB devices are watched at the OS level, and banned apps are closed the moment they open.',
    },
  },
  {
    icon: BrainCircuit,
    tech: 'MediaPipe · YAMNet',
    title: { vi: 'AI chạy ngay trên máy thí sinh', en: 'AI runs on the candidate’s own machine' },
    desc: {
      vi: 'Nhận diện khuôn mặt, hướng nhìn, chớp mắt và tiếng nói ngay trên CPU, không cần card đồ hoạ. Phản hồi tức thì, vẫn chạy khi mạng yếu, và chỉ kết quả được gửi đi thay vì toàn bộ luồng dữ liệu thô.',
      en: 'Face, gaze, blink and speech detection run on the CPU with no graphics card. Instant feedback, keeps working on a weak network, and only the findings are sent instead of raw streams.',
    },
  },
  {
    icon: ListChecks,
    tech: 'Trắc nghiệm · Tự luận',
    title: { vi: 'Đủ dạng câu hỏi', en: 'Every question type' },
    desc: {
      vi: 'Một hoặc nhiều đáp án, đúng sai, điền khuyết, tự luận, nhóm câu theo đoạn văn, câu nghe. Đề rút ngẫu nhiên theo tỉ lệ độ khó cho từng thí sinh.',
      en: 'Single and multiple choice, true/false, fill in the blanks, essays, passage groups and listening. Each candidate draws a random paper by difficulty ratio.',
    },
  },
  {
    icon: Code2,
    tech: 'C/C++ · Python · Java',
    title: { vi: 'Thi lập trình như trên máy thật', en: 'Coding exams like on a real machine' },
    desc: {
      vi: 'Trình soạn code có tô màu, chạy thử với terminal ngay trong app, nộp bài chấm theo test case. Code nháp được tự lưu.',
      en: 'A highlighted editor, test runs with a terminal inside the app, submissions graded by test cases. Drafts are saved automatically.',
    },
  },
  {
    icon: RadioTower,
    tech: 'Go · WebRTC',
    title: { vi: 'Giám sát cả phòng thi theo thời gian thực', en: 'A whole room, live' },
    desc: {
      vi: 'Camera, màn hình và âm thanh của mọi thí sinh trên một lưới. Cảnh báo thông minh chỉ bật khi vi phạm nặng hoặc lặp lại, giám thị không bị ngập thông báo.',
      en: 'Every candidate’s camera, screen and sound on one grid. Smart alerts fire only for serious or repeated violations, so proctors are not flooded.',
    },
  },
  {
    icon: ScanEye,
    tech: 'YOLO · Face match',
    title: { vi: 'AI máy chủ khoá bài ngay', en: 'Server AI locks the paper at once' },
    desc: {
      vi: 'Thấy điện thoại, sách, người thứ hai hay khuôn mặt khác người đăng ký là bài bị che ngay, cho tới khi thí sinh khắc phục hoặc xác thực lại.',
      en: 'A phone, a book, a second person or a different face covers the paper at once, until the candidate fixes it or verifies again.',
    },
  },
  {
    icon: Smartphone,
    tech: 'QR · Không cài app',
    title: { vi: 'Điện thoại thành camera phụ', en: 'A phone becomes the second camera' },
    desc: {
      vi: 'Quét mã QR là điện thoại quay góc nghiêng bàn thi, không cần cài thêm ứng dụng. Nhấc máy hay tắt màn hình đều bị phát hiện.',
      en: 'Scan a QR code and the phone films the desk from the side, with nothing to install. Lifting it or turning the screen off is detected.',
    },
  },
  {
    icon: FileSearch,
    tech: 'Clip · Nhật ký · Biên bản',
    title: { vi: 'Bằng chứng rõ ràng, người quyết định', en: 'Clear evidence, people decide' },
    desc: {
      vi: 'Mỗi vi phạm kèm clip camera, màn hình và điện thoại, cùng nhật ký từng câu trả lời và phím gõ. Giám thị duyệt rồi mới xuất biên bản, hệ thống không tự phạt.',
      en: 'Every violation comes with camera, screen and phone clips, plus a log of each answer and keystroke. Proctors review before a report is issued; the system never punishes on its own.',
    },
  },
];

function Shot({ src, icon: Icon, tech, big }: { src: string; icon: LucideIcon; tech: string; big: boolean }) {
  const [failed, setFailed] = useState(false);
  if (src && !failed) {
    return <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className={`w-full border-b border-slate-200 object-cover ${big ? 'aspect-video' : 'aspect-[16/10]'}`} />;
  }
  return (
    <div className={`relative flex w-full items-center justify-center overflow-hidden border-b border-slate-200 bg-slate-50 ${big ? 'aspect-video' : 'aspect-[16/10]'}`}>
      <div
        className="absolute inset-0 opacity-60"
        style={{ backgroundImage: 'radial-gradient(#cbd5e1 1px, transparent 1px)', backgroundSize: '18px 18px' }}
        aria-hidden
      />
      <Icon className={`relative text-blue-600/80 ${big ? 'size-16' : 'size-11'}`} strokeWidth={1.4} />
      <span className="absolute bottom-3 left-3 rounded-md bg-white/90 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200">{tech}</span>
    </div>
  );
}

/** What sets the product apart; each tile takes a screenshot from the site settings (media.advantage.N). */
export default function Advantages() {
  const site = useSite();
  const lang = site.lang === 'en' ? 'en' : 'vi';

  return (
    <section className="border-b border-slate-200 bg-white py-16 sm:py-24">
      <div className="mx-auto max-w-[1240px] px-4 sm:px-6 lg:px-8">
        <SectionHead
          eyebrow={lang === 'vi' ? 'Ưu điểm' : 'Why it works'}
          title={lang === 'vi' ? 'Nhẹ trên máy thí sinh, chặt trong phòng thi' : 'Light on the laptop, strict in the exam room'}
          desc={
            lang === 'vi'
              ? 'Một hệ thống cho cả thi trắc nghiệm lẫn lập trình, chạy trên máy sẵn có của sinh viên.'
              : 'One system for both quizzes and coding exams, running on the laptops students already own.'
          }
        />
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-6">
          {ADVANTAGES.map((a, i) => {
            const big = i < 2;
            return (
              <article key={a.tech} className={`flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white ${big ? 'sm:col-span-1 lg:col-span-3' : 'lg:col-span-2'}`}>
                <Shot src={site.get(`media.advantage.${i + 1}`)} icon={a.icon} tech={a.tech} big={big} />
                <div className={big ? 'p-7' : 'p-6'}>
                  <h3 className={`font-bold leading-snug text-slate-900 ${big ? 'text-[21px]' : 'text-[17px]'}`}>{a.title[lang]}</h3>
                  <p className={`mt-2.5 leading-relaxed text-slate-600 ${big ? 'text-[15px]' : 'text-[14.5px]'}`}>{a.desc[lang]}</p>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
