<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('team_members', function (Blueprint $table) {
            $table->id();
            $table->string('name', 120);
            $table->string('role_vi', 160);
            $table->string('role_en', 160)->nullable();
            $table->text('bio_vi')->nullable();
            $table->text('bio_en')->nullable();
            $table->string('badge_vi', 80)->nullable();
            $table->string('badge_en', 80)->nullable();
            $table->string('meta', 80)->nullable();
            $table->string('photo_url', 500)->nullable();
            $table->string('email', 190)->nullable();
            $table->string('phone', 40)->nullable();
            $table->string('github', 255)->nullable();
            $table->string('linkedin', 255)->nullable();
            $table->string('group', 80)->default('Nhóm phát triển');
            $table->boolean('featured')->default(false);
            $table->unsignedInteger('sort_order')->default(0);
            $table->boolean('visible')->default(true);
            $table->timestamps();
            $table->index(['visible', 'sort_order']);
        });

        // the members that were hardcoded in About.tsx, so the page looks the same after the deploy
        $now = now();
        $team = 'Nhóm phát triển';
        $it = 'Khoa Công nghệ Thông tin, Trường Đại học Mở TP.HCM';
        $itEn = 'Faculty of Information Technology, Ho Chi Minh City Open University';
        $rows = [
            ['Lê Minh Khôi', 'Trưởng nhóm đề án', 'Project Leader & Operations Lead', 'Nghiên cứu mô hình trí tuệ nhân tạo (MobileFaceNet, YOLOX), điều phối vận hành kỳ thi thử và trực hỗ trợ kỹ thuật xử lý sự cố.', 'Lead on-device AI research (MobileFaceNet, YOLOX), orchestrates pilot exam operations, and handles incident management.', 'TRƯỞNG NHÓM & VẬN HÀNH', 'TEAM LEADER & OPERATIONS', 'MSSV: 2351050084', 'minkhoi.dev@gmail.com', '0387 291 237', $team, true],
            ['Nguyễn Thanh Triều', 'Kỹ sư kỹ thuật & hạ tầng', 'Technical & Infrastructure Lead', 'Phát triển ứng dụng khóa môi trường thi (Kiosk lockdown), máy chủ điều phối, kiểm thử tải và tối ưu mô hình thị giác máy tính.', 'Architects OS-level Kiosk lockdown client, SFU signaling server, stress testing, and edge computer vision inference pipelines.', 'KỸ THUẬT & HẠ TẦNG', 'SYSTEMS & INFRASTRUCTURE', 'MSSV: 2251052127', 'trieukon1011@gmail.com', '0772 816 986', $team, false],
            ['Cao Đỗ Huyền Trân', 'Phụ trách dữ liệu & pháp lý', 'Data Privacy & Legal Lead', 'Xây dựng hồ sơ đánh giá tác động dữ liệu cá nhân (DPIA), thỏa thuận xử lý dữ liệu (DPA), tư vấn thủ tục thành lập pháp nhân và kế toán.', 'Formulates Data Protection Impact Assessment (DPIA), Data Processing Agreements (DPA), legal compliance, and entity incorporation.', 'DỮ LIỆU & PHÁP LÝ', 'PRIVACY & LEGAL COMPLIANCE', 'MSSV: 2454050030', '2454050030tran@ou.edu.vn', null, $team, false],
            ['Lê Phan Huyền Trang', 'Phụ trách kinh doanh & truyền thông', 'Business Development & Partnerships', 'Liên hệ các đơn vị khoa/trường, tổ chức chương trình thí điểm, phỏng vấn nhu cầu khách hàng, xây dựng bảng báo giá và kế hoạch tiếp thị B2B.', 'Liaises with university faculties, coordinates pilot trial rollouts, user interviews, institutional quotations, and B2B marketing.', 'KINH DOANH & TRUYỀN THÔNG', 'BUSINESS & PARTNERSHIPS', 'MSSV: 2454052084', 'huyentrang11k6@gmail.com', '0868 772 951', $team, false],
            ['Phạm Thị Diễm Kiều', 'Phụ trách tài chính & quản trị rủi ro', 'Finance & Risk Governance Lead', 'Lập mô hình tài chính kế toán, hạch toán định phí và biến phí phục vụ, quản trị rủi ro pháp lý và quy chuẩn dữ liệu sinh trắc học.', 'Builds financial unit economics, tracks fixed and variable operational costs, and manages biometric data risk governance.', 'TÀI CHÍNH & RỦI RO', 'FINANCE & RISK GOVERNANCE', 'MSSV: 2551050116', 'kiiz602103@gmail.com', '0387 631 476', $team, false],
            ['ThS. Nguyễn Trung Hậu', 'Cố vấn chuyên môn kinh tế', 'Economic & Business Faculty Advisor', $it, $itEn, null, null, null, null, null, 'Cố vấn', false],
            ['ThS. Dương Hữu Thành', 'Cố vấn chuyên môn kỹ thuật', 'Technical & Engineering Faculty Advisor', $it, $itEn, null, null, null, null, null, 'Cố vấn', false],
        ];
        foreach ($rows as $i => [$name, $roleVi, $roleEn, $bioVi, $bioEn, $badgeVi, $badgeEn, $meta, $email, $phone, $group, $featured]) {
            DB::table('team_members')->insert([
                'name' => $name, 'role_vi' => $roleVi, 'role_en' => $roleEn, 'bio_vi' => $bioVi, 'bio_en' => $bioEn,
                'badge_vi' => $badgeVi, 'badge_en' => $badgeEn, 'meta' => $meta, 'email' => $email, 'phone' => $phone,
                'group' => $group, 'featured' => $featured, 'sort_order' => ($i + 1) * 10, 'visible' => true,
                'created_at' => $now, 'updated_at' => $now,
            ]);
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('team_members');
    }
};
