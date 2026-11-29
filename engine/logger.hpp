#pragma once

#include <chrono>
#include <ctime>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <mutex>
#include <sstream>
#include <string>

class EngineLogger {
public:
    static void init(const std::string& logFilePath) {
        std::lock_guard<std::mutex> lock(getMutex());
        getLogPath() = logFilePath;
    }

    static void warn(const std::string& message) {
        write("WARNING", message);
    }

    static void error(const std::string& message) {
        write("ERROR", message);
    }

    static void critical(const std::string& message) {
        write("CRITICAL", message);
    }

private:
    static std::string& getLogPath() {
        static std::string path = "../data/system.log";
        return path;
    }

    static std::mutex& getMutex() {
        static std::mutex mtx;
        return mtx;
    }

    static void write(const std::string& level, const std::string& message) {
        std::lock_guard<std::mutex> lock(getMutex());
        auto now = std::chrono::system_clock::now();
        std::time_t now_c = std::chrono::system_clock::to_time_t(now);
        std::tm tm_buf{};
#ifdef _WIN32
        localtime_s(&tm_buf, &now_c);
#else
        localtime_r(&now_c, &tm_buf);
#endif
        std::ostringstream oss;
        oss << "[" << std::put_time(&tm_buf, "%Y-%m-%d %H:%M:%S") << "] "
            << "[ENGINE] [" << level << "] " << message << "\n";

        std::string line = oss.str();
        std::cerr << line;

        std::ofstream ofs(getLogPath(), std::ios::app);
        if (ofs.is_open()) {
            ofs << line;
        }
    }
};