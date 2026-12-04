fn main() {
    println!("cargo:rerun-if-changed=windows-admin.manifest");
    let mut attrs = tauri_build::Attributes::new();
    // release builds ask for administrator (see docs/CLIENT_SECURITY.md); debug keeps Tauri's default manifest
    if std::env::var("PROFILE").as_deref() == Ok("release") {
        attrs = attrs.windows_attributes(
            tauri_build::WindowsAttributes::new().app_manifest(include_str!("windows-admin.manifest")),
        );
    }
    if let Err(error) = tauri_build::try_build(attrs) {
        println!("{error:#}");
        std::process::exit(1);
    }
}
