import { BrainCircuit, Code2, Cpu, FileSearch, ListChecks, ClipboardList, MonitorSmartphone, RadioTower, ScanEye, ShieldCheck, Smartphone, type LucideIcon } from 'lucide-react';
import { SectionHead } from '@/components/public/blocks';
import { useSite } from '@/hooks/use-site';

type L = { vi: string; en: string };

interface Leaf {
  icon: LucideIcon;
  tech: string;
  title: L;
  desc: L;
}

interface Branch {
  icon: LucideIcon;
  title: L;
  leaves: Leaf[];
}

const BRANCHES: Branch[] = [
  {
    icon: MonitorSmartphone,
    title: { vi: 'Trên máy thí sinh', en: 'On the candidate’s machine' },
    leaves: [
      {
        icon: Cpu,
        tech: 'Rust · Tauri',
        title: { vi: 'App thi viết bằng Rust', en: 'Exam app written in Rust' },
        desc: {
          vi: 'Bộ cài nhỏ, mở nhanh, ít tốn RAM. Bàn phím, cửa sổ, tiến trình, màn hình và USB được theo dõi ở tầng hệ điều hành; phần mềm cấm bị đóng ngay khi vừa mở.',
          en: 'Small installer, fast start, little RAM. Keyboard, windows, processes, displays and USB are watched at the OS level; banned apps close the moment they open.',
        },
      },
      {
        icon: BrainCircuit,
        tech: 'MediaPipe · YAMNet',
        title: { vi: 'AI chạy ngay trên máy', en: 'AI on the device' },
        desc: {
          vi: 'Khuôn mặt, hướng nhìn, chớp mắt và tiếng nói được nhận diện trên CPU, không cần card đồ hoạ, vẫn chạy khi mạng yếu.',
          en: 'Face, gaze, blink and speech detection on the CPU, no graphics card, still working on a weak network.',
        },
      },
      {
        icon: Smartphone,
        tech: 'QR · Không cài app',
        title: { vi: 'Điện thoại thành camera phụ', en: 'A phone as second camera' },
        desc: {
          vi: 'Quét mã QR là điện thoại quay góc nghiêng bàn thi. Nhấc máy hay tắt màn hình đều bị phát hiện.',
          en: 'Scan a QR code and the phone films the desk from the side. Lifting it or turning the screen off is detected.',
        },
      },
    ],
  },
  {
    icon: ClipboardList,
    title: { vi: 'Đề thi và bài làm', en: 'Papers and answers' },
    leaves: [
      {
        icon: ListChecks,
        tech: 'Trắc nghiệm · Tự luận',
        title: { vi: 'Đủ dạng câu hỏi', en: 'Every question type' },
        desc: {
          vi: 'Một hoặc nhiều đáp án, đúng sai, điền khuyết, tự luận, nhóm câu theo đoạn văn, câu nghe. Mỗi thí sinh rút đề ngẫu nhiên theo tỉ lệ độ khó.',
          en: 'Single and multiple choice, true/false, fill in the blanks, essays, passage groups, listening. Each candidate draws a random paper by difficulty.',
        },
      },
      {
        icon: Code2,
        tech: 'C/C++ · Python · Java',
        title: { vi: 'Thi lập trình như trên máy thật', en: 'Coding exams like a real machine' },
        desc: {
          vi: 'Trình soạn code tô màu, chạy thử với terminal và test mẫu ngay trong app, code nháp tự lưu. Giảng viên xem lại từng lần nộp.',
          en: 'A highlighted editor, test runs with a terminal and sample tests inside the app, drafts saved automatically. Teachers review every submission.',
        },
      },
    ],
  },
  {
    icon: ShieldCheck,
    title: { vi: 'Phòng thi và bằng chứng', en: 'Exam room and evidence' },
    leaves: [
      {
        icon: RadioTower,
        tech: 'Go · WebRTC',
        title: { vi: 'Giám sát trực tiếp cả phòng', en: 'The whole room, live' },
        desc: {
          vi: 'Camera, màn hình và âm thanh của mọi thí sinh trên một lưới. Cảnh báo chỉ bật khi vi phạm nặng hoặc lặp lại.',
          en: 'Every candidate’s camera, screen and sound on one grid. Alerts fire only for serious or repeated violations.',
        },
      },
      {
        icon: ScanEye,
        tech: 'YOLO · Face match',
        title: { vi: 'AI máy chủ khoá bài ngay', en: 'Server AI locks the paper' },
        desc: {
          vi: 'Điện thoại, sách, người thứ hai hay khuôn mặt khác người đăng ký: bài bị che cho tới khi thí sinh khắc phục hoặc xác thực lại.',
          en: 'A phone, a book, a second person or a different face covers the paper until the candidate fixes it or verifies again.',
        },
      },
      {
        icon: FileSearch,
        tech: 'Clip · Nhật ký · Biên bản',
        title: { vi: 'Bằng chứng rõ, người quyết định', en: 'Clear evidence, people decide' },
        desc: {
          vi: 'Mỗi vi phạm kèm clip camera, màn hình, điện thoại và nhật ký từng câu trả lời. Giám thị duyệt rồi mới xuất biên bản.',
          en: 'Each violation comes with camera, screen and phone clips plus a log of every answer. Proctors review before a report is issued.',
        },
      },
    ],
  },
];

/** What sets the product apart, drawn as a tree: the product in the middle, three branches, one leaf per strength. */
export default function Advantages() {
  const site = useSite();
  const lang = site.lang === 'en' ? 'en' : 'vi';
  const brand = site.get('brand.name') || 'FoxyExam';

  return (
    <section className="border-b border-slate-200 bg-slate-50/60 py-16 sm:py-24">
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

        {/* root */}
        <div className="flex flex-col items-center">
          <div className="rounded-full bg-blue-600 px-7 py-3 text-lg font-extrabold tracking-tight text-white shadow-[0_8px_24px_-8px_rgba(37,99,235,0.6)]">{brand}</div>
          <div className="h-8 w-px bg-blue-300" aria-hidden />
        </div>

        <div className="relative grid gap-10 lg:grid-cols-3 lg:gap-6">
          {/* the bar that joins the three branches, desktop only */}
          <div className="absolute left-[16.67%] right-[16.67%] top-0 hidden h-px bg-blue-300 lg:block" aria-hidden />

          {BRANCHES.map((b) => (
            <div key={b.title.en} className="relative flex flex-col items-stretch lg:pt-8">
              <div className="absolute left-1/2 top-0 hidden h-8 w-px bg-blue-300 lg:block" aria-hidden />
              <div className="mx-auto flex items-center gap-2 rounded-xl border border-blue-200 bg-white px-4 py-2.5 text-[15px] font-bold text-slate-900">
                <b.icon className="size-4 text-blue-600" />
                {b.title[lang]}
              </div>

              <ul className="relative ml-5 mt-4 flex flex-col gap-3 border-l border-blue-200 pl-5">
                {b.leaves.map((l) => (
                  <li key={l.tech} className="relative">
                    <span className="absolute -left-5 top-6 h-px w-5 bg-blue-200" aria-hidden />
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <div className="flex items-start gap-3">
                        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-blue-50 text-blue-600">
                          <l.icon className="size-[18px]" strokeWidth={1.8} />
                        </span>
                        <div className="min-w-0">
                          <h3 className="text-[15.5px] font-bold leading-snug text-slate-900">{l.title[lang]}</h3>
                          <p className="mt-0.5 text-[12px] font-semibold text-blue-700/80">{l.tech}</p>
                        </div>
                      </div>
                      <p className="mt-2.5 text-[14px] leading-relaxed text-slate-600">{l.desc[lang]}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
