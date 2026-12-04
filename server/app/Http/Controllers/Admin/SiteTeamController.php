<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Admin\Concerns\PlatformOnly;
use App\Http\Controllers\Controller;
use App\Models\TeamMember;
use App\Support\Audit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** Team members shown on the public About page. */
class SiteTeamController extends Controller
{
    use PlatformOnly;

    private const SAFE_URL = 'regex:#^(https?://|/(?!/))#i';

    private function validated(Request $request): array
    {
        $v = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'role_vi' => ['required', 'string', 'max:160'],
            'role_en' => ['nullable', 'string', 'max:160'],
            'bio_vi' => ['nullable', 'string', 'max:2000'],
            'bio_en' => ['nullable', 'string', 'max:2000'],
            'badge_vi' => ['nullable', 'string', 'max:80'],
            'badge_en' => ['nullable', 'string', 'max:80'],
            'meta' => ['nullable', 'string', 'max:80'],
            'photo_url' => ['nullable', 'string', 'max:500', self::SAFE_URL],
            'email' => ['nullable', 'email', 'max:190'],
            'phone' => ['nullable', 'string', 'max:40'],
            'github' => ['nullable', 'url:http,https', 'max:255'],
            'linkedin' => ['nullable', 'url:http,https', 'max:255'],
            'group' => ['required', 'string', 'max:80'],
            'featured' => ['boolean'],
            'visible' => ['boolean'],
        ]);
        foreach (['name', 'role_vi', 'role_en', 'bio_vi', 'bio_en', 'badge_vi', 'badge_en', 'meta', 'phone', 'group'] as $k) {
            if (isset($v[$k])) {
                $v[$k] = trim(strip_tags($v[$k]));
            }
        }

        return $v;
    }

    public function store(Request $request)
    {
        $this->authorizePlatform();
        $data = $this->validated($request);
        $data['sort_order'] = (int) TeamMember::max('sort_order') + 10;
        $m = TeamMember::create($data);
        Audit::record('site.team.create', "Thêm thành viên {$m->name}", 'team_member', $m->id);

        return back()->with('success', 'Đã thêm thành viên.');
    }

    public function update(Request $request, int $id)
    {
        $this->authorizePlatform();
        $m = TeamMember::findOrFail($id);
        $m->update($this->validated($request));
        Audit::record('site.team.update', "Sửa thành viên {$m->name}", 'team_member', $m->id);

        return back()->with('success', 'Đã lưu thành viên.');
    }

    public function destroy(int $id)
    {
        $this->authorizePlatform();
        $m = TeamMember::findOrFail($id);
        $m->delete();
        Audit::record('site.team.delete', "Xoá thành viên {$m->name}", 'team_member', $id);

        return back()->with('success', 'Đã xoá thành viên.');
    }

    /** New order (and visibility) for the whole list, as arranged in the editor. */
    public function reorder(Request $request)
    {
        $this->authorizePlatform();
        $v = $request->validate([
            'items' => ['required', 'array', 'max:500'],
            'items.*.id' => ['required', 'integer', 'distinct'],
            'items.*.visible' => ['required', 'boolean'],
        ]);
        DB::transaction(function () use ($v) {
            foreach (array_values($v['items']) as $i => $item) {
                TeamMember::whereKey($item['id'])->update(['sort_order' => ($i + 1) * 10, 'visible' => (bool) $item['visible']]);
            }
        });
        Audit::record('site.team.reorder', 'Sắp xếp lại đội ngũ trên website', null, null, ['count' => count($v['items'])]);

        return back()->with('success', 'Đã lưu thứ tự đội ngũ.');
    }
}
