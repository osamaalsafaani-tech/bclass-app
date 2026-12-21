// Bclass Global Configuration & Default Seed Accounts
window.BCLASS_CONFIG = {
  appVersion: 3,
  versionCheckUrl: "https://bclass-app.pages.dev/version.json",
  supabaseUrl: "https://pjqhgwkvetfjpahxfxvq.supabase.co",
  supabaseAnonKey: "sb_publishable_-Kqk6vwEfTw5aQil1-glaQ_B_O7jiAl",
  defaultBranding: {
    companyName: "Route Plan",
    logoDataUrl: "./assets/company-logo.png",
    primaryColor: "#1c3178",
    secondaryColor: "#d97706",
    geofenceMeters: 150,
    vatRate: 15,
    marginMin: 15,
    marginMax: 20
  },
  // Default accounts: Master Super Admin (admin / 7719) + 6 Bclass reps
  defaultUsers: [
    { id: 1, username: "admin", email: "admin@bclass.com", password: "7719", repCode: "6873", fullName: "أسامة الصعفاني (المدير العام)", role: "super_admin", supervisorUsername: "", isActive: true, browserOpens: 0, preferredLang: "ar" },
    { id: 2, username: "1749@bclass.com", email: "1749@bclass.com", password: "1749", repCode: "1749", fullName: "ابوبكر عمر", role: "rep", supervisorUsername: "admin", isActive: true, browserOpens: 0, preferredLang: "ar" },
    { id: 3, username: "3587@bclass.com", email: "3587@bclass.com", password: "3587", repCode: "3587", fullName: "محمد عبد النبي", role: "rep", supervisorUsername: "admin", isActive: true, browserOpens: 0, preferredLang: "ar" },
    { id: 4, username: "3572@bclass.com", email: "3572@bclass.com", password: "3572", repCode: "3572", fullName: "اسامة محمد", role: "rep", supervisorUsername: "admin", isActive: true, browserOpens: 0, preferredLang: "ar" },
    { id: 5, username: "9775@bclass.com", email: "9775@bclass.com", password: "9775", repCode: "9775", fullName: "مصعب ابراهيم", role: "rep", supervisorUsername: "admin", isActive: true, browserOpens: 0, preferredLang: "ar" },
    { id: 6, username: "10846@bclass.com", email: "10846@bclass.com", password: "10846", repCode: "10846", fullName: "Mahmoud Ahmed", role: "rep", supervisorUsername: "admin", isActive: true, browserOpens: 0, preferredLang: "en" },
    { id: 7, username: "8083@bclass.com", email: "8083@bclass.com", password: "8083", repCode: "8083", fullName: "ولاء الدين", role: "rep", supervisorUsername: "admin", isActive: true, browserOpens: 0, preferredLang: "ar" },
    { id: 8, username: "test@optcl.net", email: "test@optcl.net", password: "7719", repCode: "9999", fullName: "حساب تجريبي (أسامة)", role: "rep", supervisorUsername: "admin", isActive: true, browserOpens: 0, preferredLang: "ar" }
  ]
};
